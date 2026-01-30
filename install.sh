#!/bin/bash

# Installation script for USB Printer Server
# This will set up auto-start on macOS boot

set -e

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
NODE_PATH=$(which node)

if [ -z "$NODE_PATH" ]; then
    echo "❌ Node.js not found. Please install Node.js first."
    exit 1
fi

echo "📦 Installing dependencies..."
cd "$SCRIPT_DIR"
npm install

echo "🔧 Creating LaunchAgent..."

# Create LaunchAgent directory if it doesn't exist
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
mkdir -p "$LAUNCH_AGENTS_DIR"

# Create plist file
PLIST_FILE="$LAUNCH_AGENTS_DIR/com.printer.server.plist"

cat > "$PLIST_FILE" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.printer.server</string>
    <key>ProgramArguments</key>
    <array>
        <string>$NODE_PATH</string>
        <string>$SCRIPT_DIR/server-escpos.js</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>$SCRIPT_DIR/logs/server.log</string>
    <key>StandardErrorPath</key>
    <string>$SCRIPT_DIR/logs/server-error.log</string>
    <key>WorkingDirectory</key>
    <string>$SCRIPT_DIR</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
        <key>PORT</key>
        <string>3000</string>
    </dict>
</dict>
</plist>
EOF

# Create logs directory
mkdir -p "$SCRIPT_DIR/logs"

echo "✅ LaunchAgent created at: $PLIST_FILE"

# Load the service
echo "🚀 Loading service..."
launchctl load "$PLIST_FILE" 2>/dev/null || launchctl load -w "$PLIST_FILE"

echo ""
echo "✅ Installation complete!"
echo ""
echo "📋 Service management commands:"
echo "   Start:   launchctl start com.printer.server"
echo "   Stop:    launchctl stop com.printer.server"
echo "   Restart: launchctl unload $PLIST_FILE && launchctl load $PLIST_FILE"
echo "   Status:  launchctl list | grep printer"
echo "   Logs:    tail -f $SCRIPT_DIR/logs/server.log"
echo ""
echo "🌐 Server will be available at: http://$(ipconfig getifaddr en0 2>/dev/null || echo 'your-ip'):3000"
echo ""
