import json
import tempfile
import unittest
from pathlib import Path

from stamp_origin import licence_kind, stamp_sources

SOURCES = {
    "sources": [
        {"id": "girl-powers", "name": "Girl Powers", "licence": "purchased", "paid": True},
        {"id": "medieval-houses", "name": "Medieval", "licence": "purchased", "paid": True, "category": "medieval_houses"},
        {"id": "cubiq", "name": "Cubiq", "licence": "none stated", "category": "redstone"},
        {"id": "klausmond-elevators", "name": "Klausmond", "licence": "our own drawings, credited", "category": "redstone"},
        {"id": "whisper-cabinet", "name": "Whisper", "licence": "private", "category": "redstone"},
    ]
}


class StampOriginTests(unittest.TestCase):
    def test_kinds(self):
        self.assertEqual(licence_kind({"paid": True, "licence": "purchased"}), "bought")
        self.assertEqual(licence_kind({"licence": "private"}), "private")
        self.assertEqual(licence_kind({"licence": "our own drawings"}), "ours")
        self.assertEqual(licence_kind({"licence": "none stated"}), "unlicensed")

    def test_stamp_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "sources.json").write_text(json.dumps(SOURCES), encoding="utf-8")
            stamps = {
                ("redstone", "gate"): {"source": "https://launcher.cubiq.studio/x"},
                ("redstone", "lift"): {"source": "https://www.youtube.com/watch?v=1"},
                ("redstone", "cabinet"): {"author": "Audrey Bennett"},
                ("redstone", "spiral"): {"author": "Buildprint"},
                ("redstone", "named"): {"sourceId": "cubiq"},
                ("redstone", "clock"): {"author": "Etho (EthosLab)"},
                ("redstone", "local-1a2b"): {},
                ("boats", "boats-azure-comet-x170-z23"): {},
                ("boats", "boats-azure-comet-x170-z23--stone"): {},
                ("boats", "local-3c4d"): {"author": "Someone"},
                ("medieval_houses", "house"): {},
            }
            records = []
            for (category, sid), info in stamps.items():
                folder = root / "library" / category / sid
                folder.mkdir(parents=True)
                (folder / "stamp.json").write_text(json.dumps(info), encoding="utf-8")
                records.append({"category": category, "id": sid})
            used, ids = stamp_sources(root / "library", records, root / "sources.json")
        self.assertEqual(ids, {
            "gate": "cubiq",
            "lift": "klausmond-elevators",
            "cabinet": "whisper-cabinet",
            "spiral": "ours",
            "named": "cubiq",
            "clock": "unknown",
            "local-1a2b": "unknown",
            "boats-azure-comet-x170-z23": "girl-powers",
            "boats-azure-comet-x170-z23--stone": "girl-powers",
            "local-3c4d": "unknown",
            "house": "medieval-houses",
        })
        self.assertNotIn("unknown", used)
        self.assertEqual(used["ours"]["kind"], "ours")
        self.assertEqual(used["girl-powers"]["kind"], "bought")


if __name__ == "__main__":
    unittest.main()
