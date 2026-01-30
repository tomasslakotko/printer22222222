#!/bin/bash

# Uninstall script for USB Printer Server

set -e

LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
PLIST_FILE="$LAUNCH_AGENTS_DIR/com.printer.server.plist"

if [ -f "$PLIST_FILE" ]; then
    echo "🛑 Stopping service..."
    launchctl unload "$PLIST_FILE" 2>/dev/null || true
    
    echo "🗑️  Removing LaunchAgent..."
    rm "$PLIST_FILE"
    
    echo "✅ Uninstalled successfully!"
else
    echo "ℹ️  Service not found. Nothing to uninstall."
fi
