import json
import unittest

from forex_bot.ctrader import ConnectionError, DEMO_URL, check_demo_accounts, request


class FakeSocket:
    def __init__(self, accounts):
        self.accounts = accounts
        self.messages = []

    def send(self, message):
        self.messages.append(json.loads(message))

    def recv(self):
        msg = self.messages[-1]
        kind = msg['payloadType']
        if kind == 2100:
            result = {'payloadType': 2101, 'payload': {}}
        elif kind == 2149:
            result = {'payloadType': 2150, 'payload': {'ctidTraderAccount': self.accounts}}
        elif kind == 2102:
            result = {'payloadType': 2103, 'payload': {'ctidTraderAccountId': msg['payload']['ctidTraderAccountId']}}
        else:
            raise AssertionError('Unexpected operation')
        result['clientMsgId'] = msg['clientMsgId']
        return json.dumps(result)


class CTraderTests(unittest.TestCase):
    def test_only_explicit_demo_accounts_authorized(self):
        ws = FakeSocket([{'ctidTraderAccountId': '42', 'isLive': False, 'brokerTitleShort': 'Deriv'},
                         {'ctidTraderAccountId': '43', 'isLive': True},
                         {'ctidTraderAccountId': '44'}])
        self.assertEqual(check_demo_accounts(ws, 'id', 'secret', 'token'), [{'id': '42', 'broker': 'Deriv'}])
        self.assertEqual([m['payloadType'] for m in ws.messages], [2100, 2149, 2102])
        self.assertEqual(ws.messages[-1]['payload']['ctidTraderAccountId'], '42')
        self.assertEqual(DEMO_URL, 'wss://demo.ctraderapi.com:5036')

    def test_refuses_live_and_unmarked_accounts(self):
        ws = FakeSocket([{'ctidTraderAccountId': 1, 'isLive': True}, {'ctidTraderAccountId': 2}])
        with self.assertRaisesRegex(ConnectionError, 'No explicitly marked demo'):
            check_demo_accounts(ws, 'id', 'secret', 'token')
        self.assertEqual(len(ws.messages), 2)

    def test_bad_confirmation_rejected(self):
        class BadSocket(FakeSocket):
            def recv(self):
                response = json.loads(super().recv())
                if response['payloadType'] == 2103:
                    response['payload']['ctidTraderAccountId'] = 99
                return json.dumps(response)
        with self.assertRaisesRegex(ConnectionError, 'mismatched'):
            check_demo_accounts(BadSocket([{'ctidTraderAccountId': 1, 'isLive': False}]), 'id', 'secret', 'token')

    def test_broker_error_does_not_leak_payload(self):
        class ErrorSocket(FakeSocket):
            def recv(self):
                return json.dumps({'clientMsgId': self.messages[-1]['clientMsgId'],
                                   'payloadType': 2142, 'payload': {'description': 'secret-token'}})
        with self.assertRaises(ConnectionError) as error:
            request(ErrorSocket([]), 2100, {}, 2101)
        self.assertNotIn('secret-token', str(error.exception))


if __name__ == '__main__':
    unittest.main()
