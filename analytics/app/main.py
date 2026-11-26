import hmac, os, logging
from datetime import date
from typing import Optional
from fastapi import FastAPI, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from .processing import process

log = logging.getLogger("analytics")
app = FastAPI(title="WorkSphere Analytics", version="1.0.0", description="Stateless analytics. The Express API owns all business data and sends only the slice to analyse.")

def service_auth(authorization: str = Header(default="")):
    """Service-to-service shared secret (rotate via SERVICE_TOKEN). Constant-time compare."""
    expected = os.environ.get("SERVICE_TOKEN", "")
    if not expected or not hmac.compare_digest(authorization.removeprefix("Bearer "), expected):
        raise HTTPException(401, "invalid service credentials")

class TaskIn(BaseModel):
    id: str
    status: str = Field(pattern="^(todo|in_progress|review|done)$")
    assignee_id: Optional[str] = None
    created_at: str
    completed_at: Optional[str] = None
    due_date: Optional[date] = None

class HealthRequest(BaseModel):
    org_id: str
    tasks: list[TaskIn] = Field(max_length=50_000)

@app.get("/healthz")
def healthz(): return {"status": "ok"}

@app.get("/readyz")
def readyz(): return {"status": "ready" if os.environ.get("SERVICE_TOKEN") else "misconfigured"}

@app.post("/v1/project-health", dependencies=[Depends(service_auth)])
def project_health(req: HealthRequest):
    rows = []
    for t in req.tasks:
        rows.append({"task_id": t.id, "event": "created", "ts": t.created_at, "assignee_id": t.assignee_id, "due_date": t.due_date.isoformat() if t.due_date else None})
        if t.completed_at: rows.append({"task_id": t.id, "event": "completed", "ts": t.completed_at})
    rep = process(rows)
    total = rep.tasks or 1
    return {"org_id": req.org_id, "total": rep.tasks, "completed": rep.completed, "completion_rate": round(rep.completed / total, 3),
            "overdue": rep.overdue, "avg_cycle_hours": rep.avg_cycle_hours, "workload": rep.per_assignee}
