from email.parser import BytesParser
from email.policy import default
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import wave
import os
import time


class Receiver(BaseHTTPRequestHandler):
    def handle_upload(self):
        if "/live/segments/" in self.path:
            print("live WAV started")
            if os.environ.get("PROBE_SIM"):
                time.sleep(10)
        if self.path == "/v1/attachments":
            print("relay started")
            time.sleep(15 if os.environ.get("PROBE_SCREENSHOT") else 5)
        data = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path == "/v1/attachments":
            assert self.headers["Authorization"] == "Bearer probe"
            assert self.headers["Content-Type"] == "multipart/form-data; boundary=probe"
            message = BytesParser(policy=default).parsebytes(
                b"Content-Type: multipart/form-data; boundary=probe\r\n\r\n" + data
            )
            attachment, = message.iter_parts()
            assert attachment.get_filename() == "notes.txt"
            assert attachment.get_payload(decode=True) == b"A" * 2_097_152
            print("multipart verified notes.txt", 2_097_152)
        elif self.path.endswith("/live/photos/img_1-x?elapsedMs=450"):
            assert self.command == "POST"
            assert self.headers["Authorization"] == "Bearer probe"
            assert self.headers["Content-Type"] == "image/jpeg"
            assert data == Path("../../../e2e/fixtures/meeting-check-photo.jpg").read_bytes()
            print("raw JPEG verified", self.path, len(data))
        elif self.path.startswith("/v1/meetings/"):
            assert self.command == "POST"
            assert self.headers["Authorization"] == "Bearer probe"
            assert self.headers["Content-Type"] == "audio/wav"
            with wave.open(io.BytesIO(data)) as audio:
                assert audio.getparams()[:4] == (1, 2, 16000, 1536000)
                assert audio.readframes(1536000) == bytes(3_072_000)
            print("raw WAV verified", self.path, len(data))
        else:
            assert data == b"A" * 1048576
        print(self.command, "OK", self.path, len(data))
        self.send_response(403 if self.path == "/expired" else 201)
        self.end_headers()
        self.wfile.write(b"received")
        if self.command == "POST":
            print("201 sent", self.path)

    do_PUT = do_POST = handle_upload


server = ThreadingHTTPServer(("127.0.0.1", 0), Receiver)
print(server.server_port)
server.serve_forever()
