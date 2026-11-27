package com.seating.venue.seating;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpServletResponseWrapper;
import org.springframework.boot.autoconfigure.security.SecurityProperties;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.io.PrintWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/**
 * 现有认证链在控制器之前产生 401。仅对排座路由统一错误体，
 * 保留认证链决定的状态和挑战头，以及其他接口的原有行为。
 */
@Component
@Order(SecurityProperties.DEFAULT_FILTER_ORDER - 1)
class SeatingAuthenticationErrorFilter extends OncePerRequestFilter {
    private static final Pattern SEATING_PATH = Pattern.compile(
            "/api/v2/events/[^/]+/(people|staff-seat-lookup|plans(?:/[^/]+(?:/commands(?:/[^/]+)?)?)?|releases(?:/[^/]+)?)");

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        return !SEATING_PATH.matcher(path).matches();
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        chain.doFilter(request, new HttpServletResponseWrapper(response) {
            @Override
            public void sendError(int status) throws IOException {
                sendError(status, null);
            }

            @Override
            public void sendError(int status, String message) throws IOException {
                if (status == SC_UNAUTHORIZED) {
                    setStatus(status);
                } else {
                    super.sendError(status, message);
                }
            }

            @Override
            public PrintWriter getWriter() throws IOException {
                return getStatus() == SC_UNAUTHORIZED ? new PrintWriter(Writer.nullWriter()) : super.getWriter();
            }
        });
        if (response.getStatus() == HttpServletResponse.SC_UNAUTHORIZED && !response.isCommitted()) {
            response.resetBuffer();
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            response.setCharacterEncoding(StandardCharsets.UTF_8.name());
            response.getWriter().write(SeatingJson.write(
                    SeatingFailure.error("UNAUTHENTICATED", "请提供有效服务端凭据", null, false)));
        }
    }
}
