#!/bin/bash
# Starts the city screen. Open http://127.0.0.1:8088 and press Ctrl+C here to stop it.
exec python3 "$(cd "$(dirname "$0")" && pwd)/city/server.py"
