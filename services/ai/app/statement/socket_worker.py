"""Private Unix socket transport for the restricted statement worker."""
import os
from pathlib import Path
import socket
import socketserver
import subprocess
import sys

SOCKET = "/run/finora-import/worker.sock"
MAX_REQUEST = 2 * 1024 * 1024 + 8192
MAX_REPLY = 1024 * 1024


class Extract(socketserver.StreamRequestHandler):
    def handle(self):
        self.request.settimeout(5)
        try:
            request = self.rfile.read(MAX_REQUEST + 1)
            if not request or len(request) > MAX_REQUEST:
                return
            worker = Path(__file__).with_name("worker.py")
            result = subprocess.run(
                [sys.executable, "-I", str(worker)],
                input=request,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env={"PATH": os.defpath, "LC_ALL": "C.UTF-8"},
                timeout=11,
                check=True,
            )
            if len(result.stdout) <= MAX_REPLY:
                self.wfile.write(result.stdout)
        except (OSError, subprocess.SubprocessError):
            return


class PrivateServer(socketserver.UnixStreamServer):
    def handle_error(self, request, address):
        # Never emit request contents or worker errors.
        pass


if __name__ == "__main__":
    if sys.argv[1:] == ["--check"]:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as peer:
            peer.settimeout(1)
            peer.connect(SOCKET)
    else:
        os.umask(0o077)
        Path(SOCKET).unlink(missing_ok=True)
        with PrivateServer(SOCKET, Extract) as server:
            server.serve_forever()
