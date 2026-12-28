from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
import time


class Receiver(BaseHTTPRequestHandler):
    def handle_upload(self):
        if self.path == "/relay":
            time.sleep(15 if os.environ.get("PROBE_SCREENSHOT") else 5)
        data = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path == "/relay":
            assert self.headers["Authorization"] == "Bearer probe"
            assert self.headers["Content-Type"] == "multipart/form-data; boundary=probe"
            message = BytesParser(policy=default).parsebytes(
                b"Content-Type: multipart/form-data; boundary=probe\r\n\r\n" + data
            )
            attachment, = message.iter_parts()
            assert attachment.get_filename() == "notes.txt"
            assert attachment.get_payload(decode=True) == b"A" * 2_097_152
            print("multipart verified notes.txt", 2_097_152)
        else:
            assert data == b"A" * 1048576
        print(self.command, "OK", self.path, len(data))
        self.send_response(403 if self.path == "/expired" else 201)
        self.end_headers()
        self.wfile.write(b"received")

    do_PUT = do_POST = handle_upload


server = ThreadingHTTPServer(("127.0.0.1", 0), Receiver)
print(server.server_port)
server.serve_forever()
