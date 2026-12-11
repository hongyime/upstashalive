import importlib.util
import unittest
from pathlib import Path

script = Path(__file__).resolve().parents[1] / '.github' / 'scripts' / 'checked-bot-merge.py'
spec = importlib.util.spec_from_file_location('checked_bot_merge', script)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
decision = module.decision

ALLOWED = {'dependabot[bot]'}


def pr(**overrides):
    value = {
        'state': 'open',
        'draft': False,
        'user': {'login': 'dependabot[bot]'},
        'head': {'repo': {'full_name': 'owner/repo'}, 'sha': 'head-sha'},
        'base': {'ref': 'main', 'repo': {'full_name': 'owner/repo', 'default_branch': 'main'}},
        'mergeable': True,
        'mergeable_state': 'clean',
    }
    value.update(overrides)
    return value


REQUIRED = [{'name': 'Build', 'workflow': 'Build Check', 'bucket': 'pass'}]
CHECKS = [{'name': 'Build', 'workflow': 'Build Check', 'state': 'SUCCESS', 'bucket': 'pass'}]


class DecisionTest(unittest.TestCase):
    def test_eligible(self):
        self.assertIsNone(decision(pr(), REQUIRED, CHECKS, 'head-sha', ALLOWED))

    def test_not_open(self):
        self.assertEqual(decision(pr(state='closed'), REQUIRED, CHECKS, 'head-sha', ALLOWED), 'not an eligible open bot PR')

    def test_draft(self):
        self.assertEqual(decision(pr(draft=True), REQUIRED, CHECKS, 'head-sha', ALLOWED), 'not an eligible open bot PR')

    def test_disallowed_user(self):
        self.assertEqual(decision(pr(user={'login': 'human'}), REQUIRED, CHECKS, 'head-sha', ALLOWED), 'not an eligible open bot PR')

    def test_fork(self):
        value = pr()
        value['head']['repo']['full_name'] = 'fork/repo'
        self.assertEqual(decision(value, REQUIRED, CHECKS, 'head-sha', ALLOWED), 'fork PR requires manual review')

    def test_not_default_branch(self):
        self.assertEqual(decision(pr(base={'ref': 'dev', 'repo': {'full_name': 'owner/repo', 'default_branch': 'main'}}), REQUIRED, CHECKS, 'head-sha', ALLOWED), 'not targeting the default branch')

    def test_head_changed(self):
        self.assertEqual(decision(pr(), REQUIRED, CHECKS, 'other-sha', ALLOWED), 'PR head changed')

    def test_not_mergeable(self):
        self.assertEqual(decision(pr(mergeable=False), REQUIRED, CHECKS, 'head-sha', ALLOWED), 'mergeability or repository rules are not satisfied')

    def test_dirty(self):
        self.assertEqual(decision(pr(mergeable_state='dirty'), REQUIRED, CHECKS, 'head-sha', ALLOWED), 'mergeability or repository rules are not satisfied')

    def test_missing_required_build(self):
        self.assertEqual(decision(pr(), [], CHECKS, 'head-sha', ALLOWED), 'a required Build Check / Build result is missing')

    def test_required_failed(self):
        failed = [{'name': 'Build', 'workflow': 'Build Check', 'bucket': 'fail'}]
        self.assertEqual(decision(pr(), failed, CHECKS, 'head-sha', ALLOWED), 'required checks have not all passed')

    def test_other_check_failed(self):
        other = CHECKS + [{'name': 'Test', 'workflow': 'CI', 'bucket': 'fail'}]
        self.assertEqual(decision(pr(), REQUIRED, other, 'head-sha', ALLOWED), 'other checks are unfinished or unsuccessful')

    def test_current_head_missing_success(self):
        no_success = [{'name': 'Build', 'workflow': 'Build Check', 'state': 'PENDING', 'bucket': 'pass'}]
        self.assertEqual(decision(pr(), REQUIRED, no_success, 'head-sha', ALLOWED), 'the current head has no successful Build Check / Build')

    def test_unfinished_check_allowed(self):
        skipping = CHECKS + [{'name': 'Lint', 'workflow': 'CI', 'bucket': 'skipping', 'state': 'SKIPPED'}]
        self.assertIsNone(decision(pr(), REQUIRED, skipping, 'head-sha', ALLOWED))


if __name__ == '__main__':
    unittest.main()
