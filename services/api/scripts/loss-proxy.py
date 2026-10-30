"""Local test proxy: discard exactly the first successful command response.
Run with Python 3; point SEATING_API_TARGET at http://127.0.0.1:8081.
No production configuration references this fault injector.
"""
from http.server import BaseHTTPRequestHandler, HTTPServer
from http.client import HTTPConnection

class Proxy(BaseHTTPRequestHandler):
    dropped = False
    def forward(self):
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        upstream = HTTPConnection('127.0.0.1', 8080, timeout=15)
        upstream.request(self.command, self.path, body, {k:v for k,v in self.headers.items() if k.lower() not in ('host','connection')})
        response = upstream.getresponse()
        data = response.read()
        if self.command == 'POST' and self.path.endswith('/commands') and response.status == 200 and not Proxy.dropped:
            Proxy.dropped = True
            self.close_connection = True
            upstream.close()
            print('Dropped committed command response', flush=True)
            return
        self.send_response(response.status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        upstream.close()
    do_GET = forward
    do_POST = forward
    def log_message(self, *args):
        pass

HTTPServer(('127.0.0.1', 8081), Proxy).serve_forever()
