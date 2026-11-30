import contextlib
import io
import os
import unittest
from unittest.mock import patch
from forex_bot.deriv_account import AccountError
from forex_bot.deriv_github import main


class GitHubCheckTests(unittest.TestCase):
    def test_success_does_not_show_account_details(self):
        stdout = io.StringIO()
        with patch.dict(os.environ, {'DERIV_APP_ID': 'app', 'DERIV_API_TOKEN': 'secret'}, clear=True), \
             patch('forex_bot.deriv_github.demo_accounts', return_value=[{'account_id': 'D123', 'balance': 42}]), \
             contextlib.redirect_stdout(stdout):
            self.assertEqual(main(), 0)
        self.assertNotIn('D123', stdout.getvalue())
        self.assertNotIn('secret', stdout.getvalue())

    def test_error_does_not_expose_exception(self):
        stderr = io.StringIO()
        with patch.dict(os.environ, {'DERIV_APP_ID': 'app', 'DERIV_API_TOKEN': 'sensitive-value'}, clear=True), \
             patch('forex_bot.deriv_github.demo_accounts', side_effect=AccountError('sensitive-value')), \
             contextlib.redirect_stderr(stderr):
            self.assertEqual(main(), 2)
        self.assertNotIn('sensitive-value', stderr.getvalue().lower())

    def test_known_category_displays_fixed_message_only(self):
        stderr = io.StringIO()
        with patch.dict(os.environ, {'DERIV_APP_ID': 'app', 'DERIV_API_TOKEN': 'sensitive-value'}, clear=True), \
             patch('forex_bot.deriv_github.demo_accounts', side_effect=AccountError('sensitive-value', 'unauthorized')), \
             contextlib.redirect_stderr(stderr):
            self.assertEqual(main(), 2)
        self.assertIn('HTTP 401', stderr.getvalue())
        self.assertNotIn('sensitive-value', stderr.getvalue())

    def test_missing_token_fails(self):
        with patch.dict(os.environ, {}, clear=True), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(main(), 2)


if __name__ == '__main__':
    unittest.main()
