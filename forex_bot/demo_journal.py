"""A fail-closed GitHub Issues journal for manually dispatched demo orders.

Issues are intentionally non-secret, but are visible to everyone who can view the
repository. This journal assumes all writers/runners of the repository are trusted.
"""
from __future__ import annotations

import json
import re
import urllib.error
import urllib.request
from datetime import datetime, timezone

from .deriv_account import NoRedirect

PREFIX = 'demo-trade-v1:'
MAX_PAGES = 50


class JournalError(Exception):
    pass


class GitHubJournal:
    def __init__(self, repository: str, token: str, opener=None):
        if (not re.fullmatch(r'[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+', repository or '')
                or repository.split('/')[1] in ('.', '..') or not token or '\n' in token or '\r' in token):
            raise JournalError('Journal configuration is missing or invalid.')
        self.base = 'https://api.github.com/repos/' + repository + '/issues'
        self.token = token
        self.opener = opener or urllib.request.build_opener(NoRedirect())

    def _call(self, path: str, method='GET', body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method, headers={
            'Authorization': 'Bearer ' + self.token, 'Accept': 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json',
        })
        try:
            with self.opener.open(req, timeout=15) as res:
                return json.loads(res.read(1_000_001))
        except (OSError, ValueError, UnicodeError):
            raise JournalError('Journal request failed. Trading remains locked.') from None

    def entries(self) -> list[dict]:
        found = []
        for page in range(1, MAX_PAGES + 1):
            items = self._call(f'?state=all&per_page=100&page={page}')
            if not isinstance(items, list):
                raise JournalError('Journal response was invalid.')
            for item in items:
                if not isinstance(item, dict) or not isinstance(item.get('title'), str):
                    raise JournalError('Journal response was invalid.')
                if item['title'].startswith(PREFIX) and 'pull_request' not in item:
                    if item.get('state') not in ('open', 'closed') or type(item.get('number')) is not int:
                        raise JournalError('Journal entry was invalid.')
                    found.append(item)
            if len(items) < 100:
                return found
        raise JournalError('Journal is too large to check safely.')

    def reserve(self, epoch: int, direction: str, now: int, account_hash: str, *, symbol: str = 'frxEURUSD') -> int:
        if (type(epoch) is not int or epoch < 0 or direction not in ('CALL', 'PUT')
                or symbol not in ('frxEURUSD', 'R_100')
                or not isinstance(account_hash, str) or not re.fullmatch(r'[0-9a-f]{64}', account_hash)):
            raise JournalError('Invalid trade signal.')
        day = datetime.fromtimestamp(now, timezone.utc).strftime('%Y-%m-%d')
        title = f'{PREFIX}{day}:{epoch}'
        entries = self.entries()
        if any(item['state'] == 'open' for item in entries):
            raise JournalError('An earlier demo journal entry is unresolved. Reconcile it first.')
        if any(item['title'].endswith(':' + str(epoch)) for item in entries):
            raise JournalError('This candle was already reserved; no repeat order is allowed.')
        if sum(item['title'].startswith(f'{PREFIX}{day}:') for item in entries) >= 3:
            raise JournalError('The daily limit of three demo reservations is reached.')
        body = json.dumps({'version': 1, 'status': 'reserved', 'candle': epoch,
                           'direction': direction, 'stake_usd': '1.00',
                           'account_hash': account_hash, 'symbol': symbol}, sort_keys=True)
        result = self._call('', 'POST', {'title': title, 'body': body})
        if (not isinstance(result, dict) or type(result.get('number')) is not int or result['number'] <= 0
                or result.get('title') != title or result.get('state') != 'open'):
            raise JournalError('Could not confirm journal reservation; trading remains locked.')
        return result['number']

    def update(self, number: int, body: dict, *, close: bool = False) -> None:
        if type(number) is not int or number <= 0:
            raise JournalError('Invalid journal entry.')
        data = {'body': json.dumps(body, sort_keys=True)}
        if close:
            data['state'] = 'closed'
        result = self._call('/' + str(number), 'PATCH', data)
        if not isinstance(result, dict) or result.get('number') != number or result.get('state') != ('closed' if close else 'open'):
            raise JournalError('Could not confirm journal update; trading remains locked.')
