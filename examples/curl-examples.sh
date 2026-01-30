#!/bin/bash

# cURL examples for Printer Server
# Update these variables for your setup
PRINTER_SERVER="http://192.168.1.110:3000"
PRINTER_NAME="Printer_USB_Printer_Port"

echo "=== Printer Server API Examples ==="
echo ""

# Health check
echo "1. Health check:"
curl -s "$PRINTER_SERVER/health" | python3 -m json.tool
echo ""

# List printers
echo "2. List printers:"
curl -s "$PRINTER_SERVER/printers" | python3 -m json.tool
echo ""

# Print text
echo "3. Print text:"
curl -X POST "$PRINTER_SERVER/print/text" \
  -H "Content-Type: application/json" \
  -d "{
    \"text\": \"Hello from cURL!\nTest print.\n\",
    \"printer\": \"$PRINTER_NAME\"
  }" | python3 -m json.tool
echo ""

# Print receipt
echo "4. Print receipt:"
curl -X POST "$PRINTER_SERVER/print/receipt" \
  -H "Content-Type: application/json" \
  -d "{
    \"header\": \"TEST STORE\",
    \"items\": [
      {\"name\": \"Item 1\", \"qty\": \"2\", \"price\": \"\$10.00\", \"total\": \"\$20.00\"},
      {\"name\": \"Item 2\", \"qty\": \"1\", \"price\": \"\$5.00\", \"total\": \"\$5.00\"}
    ],
    \"footer\": \"Thank you!\",
    \"printer\": \"$PRINTER_NAME\",
    \"cut\": true
  }" | python3 -m json.tool
echo ""

echo "Done!"
