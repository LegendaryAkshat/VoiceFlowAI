import os

import pytest

from voiceflow.db import Store


@pytest.fixture
def store(tmp_path):
    store = Store(os.getenv("TEST_DATABASE_URL", f"sqlite:///{tmp_path}/test.db"))
    store.initialize()
    yield store
    store.engine.dispose()
