#!/usr/bin/env python3
import http.server
import socketserver
import os
import webbrowser
import sys

os.chdir(r'c:\Users\admin\Desktop\Library\Projects\Personal assistant\PS')

PORT = 8000
Handler = http.server.SimpleHTTPRequestHandler

with socketserver.TCPServer(("", PORT), Handler) as httpd:
    print(f"Serving at http://127.0.0.1:{PORT}")
    print("Press Ctrl+C to stop the server")
    # Auto-open the browser
    webbrowser.open(f'http://127.0.0.1:{PORT}')
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("Server stopped")
        sys.exit(0)