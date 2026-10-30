package com.seating;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.ResponseEntity;
import java.security.Principal;
import java.util.*;
@RestController
@RequestMapping("/api/v1/events/{event}/scene-drafts/{draft}")
class SceneController {
 final SceneService service;
 SceneController(SceneService service){this.service=service;}
 @GetMapping Object load(@PathVariable String event,@PathVariable String draft,Principal actor){return service.load(event,draft,actor.getName());}
 @PostMapping("/commands") Object commit(@PathVariable String event,@PathVariable String draft,Principal actor,@RequestHeader(value="Idempotency-Key",required=false) String key,@RequestBody SceneService.Command c){return service.commit(event,draft,actor.getName(),key,c);}
 @GetMapping("/commands/{command}") Object result(@PathVariable String event,@PathVariable String draft,Principal actor,@PathVariable String command){return service.result(event,draft,actor.getName(),command);}
 @ExceptionHandler(SceneService.Rejected.class) ResponseEntity<?> rejected(SceneService.Rejected e){
  Map<String,Object> body=new LinkedHashMap<>();body.put("code",e.code);body.put("message",e.code);body.put("currentRevision",e.revision);body.put("fieldErrors",List.of());body.put("affectedIds",List.of());body.put("retryable",false);body.put("recommendedAction","RELOAD_AND_PREVIEW");body.put("traceId",UUID.randomUUID().toString());return ResponseEntity.status(e.status).body(body);
 }
 @ExceptionHandler(org.springframework.dao.DataAccessException.class) ResponseEntity<?> unavailable(){return ResponseEntity.status(503).body(Map.of("code","DATABASE_UNAVAILABLE","message","保存结果待确认，请先查回命令", "retryable",true,"recommendedAction","LOOKUP_COMMAND","traceId",UUID.randomUUID().toString()));}
 @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException.class) ResponseEntity<?> invalid(){return ResponseEntity.unprocessableEntity().body(Map.of("code","INVALID_JSON","message","请求结构不受支持"));}
}
