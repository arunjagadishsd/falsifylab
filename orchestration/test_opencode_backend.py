import unittest
from unittest.mock import patch

import opencode_backend as backend


class BackendTests(unittest.TestCase):
    @patch("opencode_backend._run")
    def test_pins_requested_model(self, run):
        run.return_value = "result"
        self.assertEqual(backend.run_worker("task"), "result")
        command = run.call_args.args[0]
        self.assertEqual(command[command.index("--model") + 1], backend.MODEL)

    @patch("opencode_backend._run")
    def test_unavailable_model_is_not_substituted(self, run):
        run.return_value = "opencode-go/another-model"
        with self.assertRaises(RuntimeError):
            backend.verify_model()

    @patch("opencode_backend._run")
    def test_smoke_requires_worker_marker(self, run):
        run.side_effect = [backend.MODEL, "unexpected"]
        with self.assertRaises(RuntimeError):
            backend.smoke_test()


if __name__ == "__main__":
    unittest.main()
