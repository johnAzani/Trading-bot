import io
import json
import unittest
import urllib.error
from forex_bot.deriv_account import ACCOUNTS_URL, AccountError, NoRedirect, demo_accounts


class FakeOpener:
    def __init__(self, payload):
        self.payload = payload
        self.requests = []
    def open(self, request, timeout):
        self.requests.append(request)
        return io.BytesIO(json.dumps(self.payload).encode())


class DerivAccountTests(unittest.TestCase):
    def test_filters_real_and_inactive_accounts_and_get_only(self):
        opener = FakeOpener({'data': [
            {'account_id': 'D1', 'account_type': 'demo', 'status': 'active', 'balance': 10000, 'currency': 'USD'},
            {'account_id': 'R1', 'account_type': 'real', 'status': 'active', 'balance': 50, 'currency': 'USD'},
            {'account_id': 'D2', 'account_type': 'demo', 'status': 'inactive', 'balance': 5, 'currency': 'USD'}]})
        self.assertEqual(demo_accounts('app', 'secret', opener), [{'account_id': 'D1', 'currency': 'USD', 'balance': 10000}])
        self.assertEqual(opener.requests[0].get_method(), 'GET')
        self.assertEqual(opener.requests[0].full_url, ACCOUNTS_URL)
        self.assertEqual(opener.requests[0].get_header('Authorization'), 'Bearer secret')

    def test_decimal_string_balance(self):
        opener = FakeOpener({'data': [{'account_id': 'D1', 'account_type': 'demo', 'status': 'active',
                                      'balance': '10000.00', 'currency': 'USD'}]})
        self.assertEqual(demo_accounts('app', 'secret', opener)[0]['balance'], 10000.0)

    def test_reject_invalid_balance(self):
        for value in (True, None, '', 'NaN', 'inf', '1e1000', '12junk', float('inf')):
            with self.subTest(value=value):
                opener = FakeOpener({'data': [{'account_id': 'D1', 'account_type': 'demo', 'status': 'active',
                                              'balance': value, 'currency': 'USD'}]})
                with self.assertRaises(AccountError) as caught:
                    demo_accounts('app', 'secret', opener)
                self.assertEqual(caught.exception.code, 'invalid_balance')

    def test_invalid_envelope_classification(self):
        with self.assertRaises(AccountError) as caught:
            demo_accounts('app', 'secret', FakeOpener({'data': {}}))
        self.assertEqual(caught.exception.code, 'invalid_envelope')

    def test_reject_missing_demo(self):
        with self.assertRaises(AccountError):
            demo_accounts('app', 'secret', FakeOpener({'data': [{'account_type': 'real'}]}))

    def test_no_secret_in_exception(self):
        class Broken:
            def open(self, request, timeout):
                raise OSError('secret')
        with self.assertRaises(AccountError) as error:
            demo_accounts('app', 'secret', Broken())
        self.assertNotIn('secret', str(error.exception))

    def test_safe_http_error_classification(self):
        class ErrorOpener:
            def __init__(self, status):
                self.status = status
            def open(self, request, timeout):
                raise urllib.error.HTTPError('https://example.test/secret', self.status, 'sensitive', {}, None)
        for status, code in [(401, 'unauthorized'), (403, 'forbidden'), (429, 'rate_limited'), (500, 'http_error')]:
            with self.subTest(status=status), self.assertRaises(AccountError) as caught:
                demo_accounts('app', 'secret', ErrorOpener(status))
            self.assertEqual(caught.exception.code, code)
            self.assertNotIn('secret', str(caught.exception))

    def test_no_demo_classification(self):
        with self.assertRaises(AccountError) as caught:
            demo_accounts('app', 'secret', FakeOpener({'data': []}))
        self.assertEqual(caught.exception.code, 'no_demo')

    def test_redirects_not_followed(self):
        self.assertIsNone(NoRedirect().redirect_request(None, None, 302, '', {}, 'https://evil.example'))


if __name__ == '__main__':
    unittest.main()
