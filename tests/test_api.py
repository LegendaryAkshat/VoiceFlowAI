import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from voiceflow.api import create_app
from voiceflow.config import Settings


@pytest.fixture
def client(tmp_path):
    settings = Settings(
        _env_file=None,
        database_url=os.getenv("TEST_DATABASE_URL", f"sqlite:///{tmp_path}/test.db"),
        operator_token="x" * 32,
        demo_mode=False,
    )
    with TestClient(create_app(settings)) as client:
        yield client


def start(client):
    data = client.post("/api/threads").json()
    return "/api/threads/" + data["id"], {"Authorization": "Bearer " + data["secret"]}


op = {"Authorization": "Bearer " + "x" * 32}


def send(client, path, auth, text):
    result = client.post(
        path + "/messages", headers=auth, json={"text": text, "request_id": uuid4().hex}
    )
    assert result.status_code == 200, result.text
    return result.json()


def test_isolation_and_validation(client):
    assert client.get("/api/health").json()["demo_access"] is False
    assert len(client.get("/api/catalog").json()) == 8
    path, auth = start(client)
    other, auth2 = start(client)
    assert client.get(path, headers=auth2).status_code == 401
    assert client.get(other, headers=auth).status_code == 401
    assert client.get("/api/desk", headers=auth).status_code == 401
    assert (
        client.get("/api/desk", headers={"Authorization": "Bearer demo-operator"}).status_code
        == 401
    )
    assert (
        client.post(
            path + "/messages", headers=auth, json={"text": "    ", "request_id": "12345678"}
        ).status_code
        == 422
    )
    assert "secret_hash" not in client.get(path, headers=auth).text
    with pytest.raises(ValueError):
        create_app(Settings(_env_file=None, demo_mode=False, operator_token=""))


def test_human_reply_and_resolution(client):
    path, auth = start(client)
    row = send(client, path, auth, "I need a human")
    case = row["cases"][0]
    desk = "/api/desk/" + row["id"] + "/" + case["id"]
    assert case in client.get("/api/desk", headers=op).json()["cases"]
    assert client.post(desk, headers=auth, json={"action": "accept"}).status_code == 401
    assert client.post(desk, headers=op, json={"action": "resolve"}).status_code == 409
    assert client.post(desk, headers=op, json={"action": "accept"}).json()["status"] == "human"
    assert send(client, path, auth, "help")["messages"][-1]["role"] == "customer"
    assert (
        client.post(desk, headers=op, json={"action": "reply", "note": "Hello!"}).status_code == 200
    )
    assert client.get(path, headers=auth).json()["messages"][-1]["text"] == "Hello!"
    assert client.post(desk, headers=op, json={"action": "resolve"}).json()["status"] == "active"
    assert send(client, path, auth, "help")["messages"][-1]["role"] == "assistant"


@pytest.mark.parametrize("decision", ["approve", "reject"])
def test_claim_requires_one_operator_decision(client, decision):
    path, auth = start(client)
    for q in ["warranty 1038", "Earbud is faulty", "yes"]:
        row = send(client, path, auth, q)
    case = row["cases"][0]
    assert case["status"] == "pending"
    url = f"/api/desk/{row['id']}/{case['id']}"
    body = {"action": decision, "note": "Reviewed"}
    assert client.post(url, headers=op, json=body).status_code == 200
    assert client.post(url, headers=op, json=body).status_code == 409
    assert decision in client.get(path, headers=auth).json()["messages"][-1]["text"]
