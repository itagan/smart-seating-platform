package com.seating;
import org.junit.jupiter.api.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties="spring.profiles.active=local")
class SceneIntegrationTest {
 @Autowired TestRestTemplate http; @Autowired JdbcTemplate db;
 final String path="/api/v1/events/golden-event/scene-drafts/draft-1";
 @BeforeAll static void isolatedDatabase(){assertThat(System.getenv("DB_URL")).as("Tests require dedicated seating_test database").endsWith("/seating_test");}
 @Test void goldenFixtureAndSnapshotRemainExact() throws Exception {
  var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
  var fixture=mapper.readTree(java.nio.file.Path.of("../../contracts/scene-golden.json").toFile());
  assertThat(state().path("document")).isEqualTo(fixture);
  var snapshot=db.queryForObject("SELECT document FROM layout_snapshot WHERE version_id='synthetic-layout-v1'",String.class);
  assertThat(send("editor","snapshot",command("snapshot",0,6)).getStatusCode().value()).isEqualTo(200);
  assertThat(db.queryForObject("SELECT document FROM layout_snapshot WHERE version_id='synthetic-layout-v1'",String.class)).isEqualTo(snapshot);
 }
 @BeforeEach void reset(){db.execute("DROP TRIGGER IF EXISTS reject_outbox");db.update("DELETE FROM command_result WHERE event_id='golden-event' AND draft_id='draft-1'");db.update("DELETE FROM scene_audit WHERE event_id='golden-event' AND draft_id='draft-1'");db.update("DELETE FROM scene_outbox WHERE event_id='golden-event' AND draft_id='draft-1'");db.update("UPDATE scene_draft SET revision=0,document=(SELECT document FROM layout_snapshot WHERE version_id='synthetic-layout-v1') WHERE event_id='golden-event' AND draft_id='draft-1'");}
 SceneService.Command command(String id,long revision,double x){return new SceneService.Command(id,1,revision,"TransformTableGroup","table-gold-1",x,5.,Math.PI/2);}
 ResponseEntity<JsonNode> send(String actor,String key,SceneService.Command c){var h=new HttpHeaders();h.set("Idempotency-Key",key);return http.withBasicAuth(actor,actor+"-local").exchange(path+"/commands",HttpMethod.POST,new HttpEntity<>(c,h),JsonNode.class);}
 JsonNode state(){return http.withBasicAuth("editor","editor-local").getForObject(path,JsonNode.class);}
 @Test void replayLookupUndoAndImmutableIdentities(){
  var before=state();var c=command("cmd-1",0,6);var first=send("editor","key-1",c);assertThat(first.getStatusCode().value()).isEqualTo(200);
  assertThat(send("editor","key-1",c).getBody()).isEqualTo(first.getBody());
  assertThat(http.withBasicAuth("editor","editor-local").getForObject(path+"/commands/cmd-1",JsonNode.class)).isEqualTo(first.getBody());
  assertThat(send("editor","key-1",command("cmd-1",0,7)).getBody().path("code").asText()).isEqualTo("IDEMPOTENCY_KEY_REUSED");
  var current=state();assertThat(current.path("revision").asInt()).isEqualTo(1);
  assertThat(current.at("/document/assignments")).isEqualTo(before.at("/document/assignments"));assertThat(current.at("/document/entity/anchors")).isEqualTo(before.at("/document/entity/anchors"));
  assertThat(send("editor","undo",new SceneService.Command("undo",1,1,"TransformTableGroup","table-gold-1",4.,4.,0.)).getStatusCode().value()).isEqualTo(200);
  assertThat(state().at("/document/entity/x").asDouble()).isEqualTo(4.); assertThat(state().at("/document/entity/z").asDouble()).isEqualTo(4.); assertThat(state().at("/document/entity/rotationY").asDouble()).isZero(); assertThat(state().at("/document/assignments")).isEqualTo(before.at("/document/assignments"));assertThat(state().path("revision").asInt()).isEqualTo(2);
  assertThat(db.queryForObject("SELECT COUNT(*) FROM scene_audit WHERE event_id='golden-event' AND draft_id='draft-1'",Integer.class)).isEqualTo(2);
  assertThat(db.queryForObject("SELECT COUNT(*) FROM scene_outbox WHERE event_id='golden-event' AND draft_id='draft-1'",Integer.class)).isEqualTo(2);
  assertThat(db.queryForObject("SELECT document FROM layout_snapshot WHERE version_id='synthetic-layout-v1'",String.class)).contains("4");
 }
 @Test void authAndOwnership(){
  assertThat(http.getForEntity(path,String.class).getStatusCode().value()).isEqualTo(401);
  assertThat(send("viewer","v",command("v",0,6)).getStatusCode().value()).isEqualTo(403);
  assertThat(send("outsider","o",command("o",0,6)).getStatusCode().value()).isEqualTo(403);
  assertThat(http.withBasicAuth("editor","editor-local").getForEntity(path.replace("golden-event","other-event"),String.class).getStatusCode().value()).isEqualTo(403);
  assertThat(state().path("revision").asInt()).isZero();
 }
 @Test void staleAndConcurrentCannotOverwrite() throws Exception {
  var executor=Executors.newFixedThreadPool(2);try{
   var a=executor.submit(()->send("editor","a",command("a",0,6)));var b=executor.submit(()->send("editor","b",command("b",0,7)));
   assertThat(List.of(a.get().getStatusCode().value(),b.get().getStatusCode().value())).containsExactlyInAnyOrder(200,409);
  }finally{executor.shutdownNow();}
  assertThat(send("editor","stale",command("stale",0,8)).getBody().path("code").asText()).isEqualTo("REVISION_CONFLICT");assertThat(state().path("revision").asInt()).isEqualTo(1);
 }
 @Test void concurrentSameKeyHasOneEffect() throws Exception {
  var executor=Executors.newFixedThreadPool(2);try{var c=command("same",0,6);var a=executor.submit(()->send("editor","same",c));var b=executor.submit(()->send("editor","same",c));assertThat(a.get().getBody()).isEqualTo(b.get().getBody());}finally{executor.shutdownNow();}
  assertThat(state().path("revision").asInt()).isEqualTo(1);assertThat(db.queryForObject("SELECT COUNT(*) FROM scene_audit WHERE event_id='golden-event' AND draft_id='draft-1'",Integer.class)).isEqualTo(1);
 }
 @Test void physicalAndEntityLockValidation(){
  assertThat(send("editor","bad",command("bad",0,0)).getBody().path("code").asText()).isEqualTo("OUT_OF_BOUNDS");
  db.update("UPDATE scene_draft SET document=JSON_SET(document,'$.entity.locked',CAST('true' AS JSON)) WHERE event_id='golden-event' AND draft_id='draft-1'");
  assertThat(send("editor","lock",command("lock",0,6)).getBody().path("code").asText()).isEqualTo("ENTITY_LOCKED");
  db.update("UPDATE scene_draft SET document=JSON_SET(document,'$.calibration.status','UNCALIBRATED') WHERE event_id='golden-event' AND draft_id='draft-1'");
  assertThat(send("editor","uncal",command("uncal",0,6)).getBody().path("code").asText()).isEqualTo("UNCALIBRATED");assertThat(state().path("revision").asInt()).isZero();
 }
 @Test void realMysqlFailureRollsBackWholeTransaction(){
  var before=state();db.execute("CREATE TRIGGER reject_outbox BEFORE INSERT ON scene_outbox FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='integration rollback probe'");
  try{assertThat(send("editor","fail",command("fail",0,6)).getStatusCode().is5xxServerError()).isTrue();}finally{db.execute("DROP TRIGGER reject_outbox");}
  assertThat(state()).isEqualTo(before);
  for(String table:List.of("command_result","scene_audit","scene_outbox")) assertThat(db.queryForObject("SELECT COUNT(*) FROM "+table+" WHERE event_id='golden-event' AND draft_id='draft-1'",Integer.class)).isZero();
 }
}
