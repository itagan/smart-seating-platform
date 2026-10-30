package com.seating;
import org.springframework.context.annotation.*;
import org.springframework.core.env.Environment;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.core.userdetails.*;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
@Configuration
class Security {
 @Bean SecurityFilterChain chain(HttpSecurity http) throws Exception {
  // Stateless Authorization header only: no cookie authentication or ambient credentials.
  return http.csrf(c->c.disable()).sessionManagement(s->s.sessionCreationPolicy(org.springframework.security.config.http.SessionCreationPolicy.STATELESS)).authorizeHttpRequests(a->a.anyRequest().authenticated()).httpBasic(b->b.authenticationEntryPoint((q,r,e)->{r.setStatus(401);r.setContentType("application/json");r.getWriter().write("{\"code\":\"UNAUTHENTICATED\",\"message\":\"请提供有效服务端凭据\"}");})).build();
 }
 @Bean UserDetailsService users(Environment env) {
  var users=new InMemoryUserDetailsManager();
  if (java.util.Arrays.asList(env.getActiveProfiles()).contains("local")) {
   var encoder=new BCryptPasswordEncoder();
   for(String actor: new String[]{"editor","viewer","outsider"}) users.createUser(User.withUsername(actor).password("{bcrypt}"+encoder.encode(env.getRequiredProperty("LOCAL_"+actor.toUpperCase()+"_PASSWORD"))).roles("USER").build());
  }
  return users;
 }
}
