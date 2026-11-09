package com.seating;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;

@Service
public class SceneService {
 final JdbcTemplate db; final ObjectMapper json;
 public SceneService(JdbcTemplate db,ObjectMapper json){this.db=db;this.json=json;}
 public record Command(String commandId,int schemaVersion,long baseRevision,String type,String entityId,Double x,Double z,Double rotationY) {}
 public static class Rejected extends RuntimeException {
  final int status; final String code; final Long revision;
  Rejected(int status,String code,Long revision){super(code);this.status=status;this.code=code;this.revision=revision;}
 }
 void reject(int status,String code,Long revision){throw new Rejected(status,code,revision);}
 void authorize(String event,String actor,boolean write){
  var rows=db.queryForList("SELECT can_edit FROM event_member WHERE event_id=? AND actor=?",event,actor);
  if(rows.isEmpty() || write && !Boolean.TRUE.equals(rows.get(0).get("can_edit"))) reject(403,"FORBIDDEN",null);
 }
 JsonNode parse(String s){try{return json.readTree(s);}catch(Exception e){throw new IllegalStateException(e);}}
 String encode(Object o){try{return json.writeValueAsString(o);}catch(Exception e){throw new IllegalStateException(e);}}
 Map<String,Object> draft(String event,String id,boolean lock){
  var rows=db.queryForList("SELECT revision,document FROM scene_draft WHERE event_id=? AND draft_id=? AND document_version=1"+(lock?" FOR UPDATE":""),event,id);
  if(rows.isEmpty()) reject(404,"DRAFT_NOT_FOUND",null);return rows.get(0);
 }
 @Transactional(readOnly=true)
 public Map<String,Object> load(String event,String id,String actor){
  authorize(event,actor,false);var row=draft(event,id,false);
  return Map.of("revision",row.get("revision"),"document",parse((String)row.get("document")));
 }
 @Transactional(readOnly=true)
 public JsonNode result(String event,String id,String actor,String command){
  authorize(event,actor,false);
  var rows=db.queryForList("SELECT r.result FROM command_result r JOIN scene_draft d USING(event_id,draft_id) WHERE r.event_id=? AND r.draft_id=? AND r.command_id=? AND d.document_version=1",event,id,command);
  if(rows.isEmpty()) reject(404,"COMMAND_NOT_FOUND",null);return parse((String)rows.get(0).get("result"));
 }
 @Transactional
 public JsonNode commit(String event,String id,String actor,String key,Command c){
  authorize(event,actor,true);
  if(key==null || !key.matches("[A-Za-z0-9-]{1,64}") || c.commandId()==null || !c.commandId().matches("[A-Za-z0-9-]{1,64}")) reject(422,"INVALID_COMMAND_ID",null);
  var row=draft(event,id,true);long revision=((Number)row.get("revision")).longValue();
  String hash;
  try{hash=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest((actor+"\n"+encode(c)).getBytes(StandardCharsets.UTF_8)));}catch(Exception e){throw new IllegalStateException(e);}
  var prior=db.queryForList("SELECT request_hash,result FROM command_result WHERE event_id=? AND draft_id=? AND idem_key=? FOR UPDATE",event,id,key);
  if(!prior.isEmpty()){
   if(!hash.equals(prior.get(0).get("request_hash"))) reject(409,"IDEMPOTENCY_KEY_REUSED",revision);
   return parse((String)prior.get(0).get("result"));
  }
  if(!db.queryForList("SELECT command_id FROM command_result WHERE event_id=? AND draft_id=? AND command_id=? FOR UPDATE",event,id,c.commandId()).isEmpty()) reject(409,"COMMAND_ID_REUSED",revision);
  if(c.baseRevision()!=revision) reject(409,"REVISION_CONFLICT",revision);
  if(c.schemaVersion()!=1 || !"TransformTableGroup".equals(c.type())) reject(422,"UNSUPPORTED_COMMAND",revision);
  if(c.x()==null || c.z()==null || c.rotationY()==null || !Double.isFinite(c.x()) || !Double.isFinite(c.z()) || !Double.isFinite(c.rotationY()) || Math.abs(c.rotationY())>Math.PI) reject(422,"INVALID_POSE",revision);
  JsonNode before=parse((String)row.get("document"));ObjectNode after=before.deepCopy();JsonNode entity=after.path("entity");
  if(before.path("schemaVersion").asInt()!=1 || !"Y_UP_METERS".equals(before.path("coordinateSystem").asText()) || !Set.of("SYNTHETIC","SURVEYED").contains(before.path("calibration").path("status").asText())) reject(422,"UNCALIBRATED",revision);
  if(!entity.path("entityId").asText().equals(c.entityId())) reject(422,"ENTITY_NOT_FOUND",revision);
  if(entity.path("locked").asBoolean()) reject(422,"ENTITY_LOCKED",revision);
  double radius=entity.path("radius").asDouble();
  if(c.x()-radius<0 || c.x()+radius>18 || c.z()-radius<0 || c.z()+radius>12.5) reject(422,"OUT_OF_BOUNDS",revision);
  ((ObjectNode)entity).put("x",c.x()).put("z",c.z()).put("rotationY",c.rotationY());
  var output=json.valueToTree(Map.of("commandId",c.commandId(),"newRevision",revision+1,"changeSet",after,"affectedDependencies",List.of("geometry"),"traceId",UUID.randomUUID().toString()));
  db.update("UPDATE scene_draft SET document=?,revision=? WHERE event_id=? AND draft_id=?",encode(after),revision+1,event,id);
  db.update("INSERT INTO scene_audit(event_id,draft_id,command_id,actor,before_document,after_document) VALUES (?,?,?,?,?,?)",event,id,c.commandId(),actor,encode(before),encode(after));
  db.update("INSERT INTO command_result(event_id,draft_id,idem_key,command_id,actor,request_hash,result) VALUES (?,?,?,?,?,?,?)",event,id,key,c.commandId(),actor,hash,encode(output));
  db.update("INSERT INTO scene_outbox(event_id,draft_id,command_id,payload) VALUES (?,?,?,?)",event,id,c.commandId(),encode(output));
  return output;
 }
}
