import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from check_docs import check_markdown


class MarkdownChecks(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / 'docs').mkdir()
        (self.root / 'asset 中文.png').write_bytes(b'fixture')
        self.page = self.root / 'docs/page.md'

    def check(self, text):
        self.page.write_text(text)
        return check_markdown(self.page, self.root)

    def test_relative_encoded_and_angle_paths(self):
        self.assertEqual([], self.check('![图](../asset%20中文.png)\n[图](<../asset 中文.png>)'))

    def test_missing_inline_and_reference_targets_fail(self):
        errors = self.check('[页](missing.md)\n[ref]: missing2.md')
        self.assertEqual(2, len(errors))
        self.assertIn(':1:', errors[0])
        self.assertIn(':2:', errors[1])

    def test_external_and_anchor_targets_are_not_fetched(self):
        self.assertEqual([], self.check('[站点](https://example.test)\n[节](#section)\n[信](mailto:a@example.test)'))

    def test_examples_in_fences_are_ignored(self):
        self.assertEqual([], self.check('````md\n[示例](missing.md)\n```\n````\n~~~\n[例](absent.md)\n~~~'))

    def test_unclosed_fence_fails(self):
        self.assertIn('unclosed code fence', self.check('```text\nexample')[0])

    def test_paths_outside_repo_fail_even_if_they_exist(self):
        self.assertTrue(self.check('[目录](../../)'))
        self.assertTrue(self.check('[绝对路径](/tmp)'))


if __name__ == '__main__':
    unittest.main()
