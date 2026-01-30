"""
Python client for Printer Server
Usage: python examples/python-client.py
"""

import requests
import json

PRINTER_SERVER = 'http://192.168.1.110:3000'
PRINTER_NAME = 'Printer_USB_Printer_Port'


class PrinterClient:
    def __init__(self, server_url, printer_name):
        self.server_url = server_url.rstrip('/')
        self.printer_name = printer_name

    def check_health(self):
        """Check server health"""
        response = requests.get(f'{self.server_url}/health')
        return response.json()

    def print_text(self, text):
        """Print plain text"""
        data = {
            'text': text,
            'printer': self.printer_name
        }
        response = requests.post(
            f'{self.server_url}/print/text',
            json=data
        )
        return response.json()

    def print_receipt(self, header='', items=None, footer='', cut=True, open_cash_drawer=False):
        """Print formatted receipt"""
        if items is None:
            items = []
        
        data = {
            'header': header,
            'items': items,
            'footer': footer,
            'cut': cut,
            'openCashDrawer': open_cash_drawer,
            'printer': self.printer_name
        }
        response = requests.post(
            f'{self.server_url}/print/receipt',
            json=data
        )
        return response.json()


# Example usage
if __name__ == '__main__':
    client = PrinterClient(PRINTER_SERVER, PRINTER_NAME)

    try:
        # Check server health
        print('Checking server health...')
        health = client.check_health()
        print(f'Server status: {health}')

        # Print text
        print('\nPrinting text...')
        result = client.print_text('Hello from POS System!\nTest print.\n')
        print(f'Result: {result}')

        # Print receipt
        print('\nPrinting receipt...')
        result = client.print_receipt(
            header='МОЙ МАГАЗИН',
            items=[
                {'name': 'Товар 1', 'qty': '2', 'price': '100₽', 'total': '200₽'},
                {'name': 'Товар 2', 'qty': '1', 'price': '50₽', 'total': '50₽'},
            ],
            footer='Спасибо за покупку!',
            cut=True
        )
        print(f'Result: {result}')

        print('\n✅ All prints sent successfully!')
    except Exception as e:
        print(f'❌ Error: {e}')
