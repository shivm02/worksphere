import os, json, tempfile
from datetime import datetime, timezone
import pytest
from fastapi.testclient import TestClient
os.environ["SERVICE_TOKEN"] = "s3cret"
from app.main import app
from app.processing import process, iter_rows, RowError

NOW = datetime(2026, 11, 25, tzinfo=timezone.utc)
c = TestClient(app); H = {"Authorization": "Bearer s3cret"}

def test_process_sample_file():
    rep = process(iter_rows("sample/activity.jsonl"), now=NOW)
    assert (rep.tasks, rep.completed, rep.skipped_rows) == (2, 1, 1)
    assert rep.avg_cycle_hours == 48.0
    assert rep.overdue == [{"task_id": "t2", "project_id": "p1", "days_overdue": 20}]
    assert rep.per_assignee["u1"] == {"assigned": 1, "completed": 1}

def test_strict_mode_raises_on_bad_row():
    with pytest.raises(RowError): process([{"task_id": "x", "event": "nope", "ts": "2026-01-01T00:00:00Z"}], strict=True)

def test_streaming_handles_large_file_without_loading_it():
    with tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False) as f:
        for i in range(200_000): f.write(json.dumps({"task_id": f"t{i%5000}", "event": "created", "ts": "2026-11-01T00:00:00Z"}) + "\n")
    import time; s = time.time(); rep = process(iter_rows(f.name), now=NOW); os.unlink(f.name)
    assert rep.tasks == 5000 and time.time() - s < 10   # benchmark guard

def test_invalid_json_line_reports_line_number():
    with tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False) as f: f.write("{bad\n")
    with pytest.raises(RowError, match="line 1"): list(iter_rows(f.name))

def test_api_requires_service_token():
    assert c.post("/v1/project-health", json={"org_id": "o", "tasks": []}).status_code == 401
    assert c.post("/v1/project-health", json={"org_id": "o", "tasks": []}, headers={"Authorization": "Bearer wrong"}).status_code == 401

def test_api_validates_payload_and_computes():
    assert c.post("/v1/project-health", headers=H, json={"org_id": "o", "tasks": [{"id": "1", "status": "bogus", "created_at": "2026-11-01T00:00:00Z"}]}).status_code == 422
    r = c.post("/v1/project-health", headers=H, json={"org_id": "o", "tasks": [{"id": "1", "status": "done", "created_at": "2026-11-01T00:00:00Z", "completed_at": "2026-11-02T00:00:00Z"}]})
    assert r.status_code == 200 and r.json()["completion_rate"] == 1.0 and r.json()["avg_cycle_hours"] == 24.0

def test_health_endpoints():
    assert c.get("/healthz").json() == {"status": "ok"} and c.get("/readyz").status_code == 200
