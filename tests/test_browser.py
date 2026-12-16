import json
from uuid import uuid4

from voiceflow.browser import BrowserDesk
from voiceflow.evaluate import SCENARIOS


async def test_browser_backend_replays_all_scenarios(tmp_path):
    desk = BrowserDesk(str(tmp_path / "browser.db"))
    for turns in SCENARIOS.values():
        account = await desk.dispatch("threads", body={})
        path = "threads/" + account["id"]
        for text, intent, fact in turns:
            response = await desk.request(
                json.dumps(
                    {
                        "path": path + "/messages",
                        "secret": account["secret"],
                        "body": {"text": text, "request_id": uuid4().hex},
                    }
                )
            )
            answer = json.loads(response)["result"]["messages"][-1]
            assert answer["details"]["intent"] == intent
            assert fact in answer["text"]
    assert "error" in json.loads(await desk.request(json.dumps({"path": path, "secret": "wrong"})))
    assert "error" in json.loads(await desk.request(json.dumps({"path": "desk"})))
    desk.store.engine.dispose()
