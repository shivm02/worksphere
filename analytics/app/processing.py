"""Streaming processing of task-activity exports (JSON Lines or CSV) in O(1) memory per task-set size.

Input row fields: task_id, project_id, event (created|status_changed|completed), status, ts (ISO-8601), assignee_id, due_date
Only per-task running state is kept; the file is read one line at a time.
"""
from __future__ import annotations
import csv, json
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, date, timezone
from typing import Iterable, Iterator, Optional

class RowError(ValueError): ...

def _ts(s: str) -> datetime:
    try:
        d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except Exception as e:
        raise RowError(f"bad timestamp {s!r}") from e
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)

def iter_rows(path: str) -> Iterator[dict]:
    with open(path, newline="", encoding="utf-8") as f:
        if path.endswith(".csv"):
            yield from csv.DictReader(f)
        else:
            for i, line in enumerate(f, 1):
                line = line.strip()
                if line:
                    try: yield json.loads(line)
                    except json.JSONDecodeError as e: raise RowError(f"line {i}: invalid JSON") from e

@dataclass
class _Task:
    project_id: str
    created: Optional[datetime] = None
    completed: Optional[datetime] = None
    assignee: Optional[str] = None
    due: Optional[date] = None

@dataclass
class Report:
    tasks: int = 0; completed: int = 0; overdue: list = field(default_factory=list)
    avg_cycle_hours: Optional[float] = None; per_assignee: dict = field(default_factory=dict)
    skipped_rows: int = 0
    def as_dict(self): return self.__dict__

def process(rows: Iterable[dict], now: Optional[datetime] = None, strict: bool = False) -> Report:
    now = now or datetime.now(timezone.utc)
    tasks: dict[str, _Task] = {}; rep = Report()
    for row in rows:
        try:
            tid, ev = str(row["task_id"]), row["event"]; ts = _ts(row["ts"])
            if ev not in ("created", "status_changed", "completed"): raise RowError(f"unknown event {ev!r}")
        except (KeyError, RowError) as e:
            if strict: raise RowError(str(e))
            rep.skipped_rows += 1; continue
        t = tasks.setdefault(tid, _Task(project_id=str(row.get("project_id", ""))))
        if row.get("assignee_id"): t.assignee = row["assignee_id"]
        if row.get("due_date"): t.due = date.fromisoformat(row["due_date"][:10])
        if ev == "created": t.created = min(ts, t.created) if t.created else ts
        if ev == "completed": t.completed = max(ts, t.completed) if t.completed else ts
    cycle_total = 0.0; per = defaultdict(lambda: {"assigned": 0, "completed": 0})
    for tid, t in tasks.items():
        rep.tasks += 1
        if t.assignee: per[t.assignee]["assigned"] += 1
        if t.completed:
            rep.completed += 1
            if t.assignee: per[t.assignee]["completed"] += 1
            if t.created: cycle_total += (t.completed - t.created).total_seconds() / 3600
        elif t.due and t.due < now.date():
            rep.overdue.append({"task_id": tid, "project_id": t.project_id, "days_overdue": (now.date() - t.due).days})
    with_cycle = sum(1 for t in tasks.values() if t.completed and t.created)
    rep.avg_cycle_hours = round(cycle_total / with_cycle, 2) if with_cycle else None
    rep.per_assignee = dict(per); rep.overdue.sort(key=lambda o: -o["days_overdue"])
    return rep
