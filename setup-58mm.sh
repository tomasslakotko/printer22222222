#!/bin/bash

# Setup script for 58mm thermal printer page size
# Usage: ./setup-58mm.sh [printer-name]

PRINTER_NAME="${1:-$(lpstat -d | awk '{print $NF}')}"

if [ -z "$PRINTER_NAME" ] || [ "$PRINTER_NAME" = "none" ]; then
    echo "❌ No printer found. Please specify printer name:"
    echo "   ./setup-58mm.sh Printer_USB_Printer_Port"
    echo ""
    echo "Available printers:"
    lpstat -p | grep "printer" | awk '{print "   - " $2}'
    exit 1
fi

echo "🔧 Setting up 58mm page size for printer: $PRINTER_NAME"
echo ""

# Set page size to 58mm width (continuous length)
# 58mm = 2.283 inches = 58mm
# Using Custom size with 58mm width and unlimited height

echo "Setting page size to 58mm (2.28 inches) width..."
lpoptions -d "$PRINTER_NAME" -o PageSize=Custom.58x0mm

if [ $? -eq 0 ]; then
    echo "✅ Page size set successfully!"
else
    echo "⚠️  Trying alternative method..."
    # Alternative: Set using inches
    lpoptions -d "$PRINTER_NAME" -o PageSize=Custom.2.28x0in
fi

echo ""
echo "📋 Current printer settings:"
lpoptions -d "$PRINTER_NAME" | grep -i "pagesize\|media"

echo ""
echo "✅ Setup complete!"
echo ""
echo "To test, run:"
echo "  echo 'Test print' | lp -d '$PRINTER_NAME'"
