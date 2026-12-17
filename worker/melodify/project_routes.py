"""Owner-authenticated REST routes for project snapshots.

These routes only persist project and section JSON. They do not manage audio
files or job lifecycles.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Path, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from .projects import ProjectConflict, ProjectError, ProjectStore


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProjectIn(_Body):
    name: str


class V13LayerIn(BaseModel):
    model_config = ConfigDict(extra="allow")
    clips: list[dict[str, Any]]


class V13ProjectIn(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str
    title: str
    updatedAt: int = Field(strict=True, ge=0, le=9_007_199_254_740_991)
    layers: list[V13LayerIn]
    compositionItems: list[dict[str, Any]]
    deleted: Literal[False] | None = None
    baseRevision: str | None = Field(default=None, pattern=r"^(initial|[0-9a-f]{32})$")


class V13DeletedProjectIn(_Body):
    id: str
    updatedAt: int = Field(strict=True, ge=0, le=9_007_199_254_740_991)
    deleted: Literal[True]
    baseRevision: str | None = Field(default=None, pattern=r"^(initial|[0-9a-f]{32})$")


class SectionIn(_Body):
    name: str
    start_s: float
    end_s: float
    content: dict[str, Any]
    speed: float = 1.0
    loop_start_s: float | None = None
    loop_end_s: float | None = None
    # Accept numeric IDs and decimal strings for clients that serialize IDs as
    # strings, but validate and persist them as canonical decimal strings.
    job_id: int | str | None = None


class ReorderIn(_Body):
    section_ids: list[str] = Field(...)


def create_project_router(projects: ProjectStore, store: Any) -> APIRouter:
    """Build the ``/api/projects`` router using project and job stores."""
    router = APIRouter(prefix="/api/projects", tags=["projects"])

    def owner(request: Request) -> str:
        email = getattr(request.state, "user_email", None)
        if not isinstance(email, str) or not email.strip():
            raise HTTPException(401, "Authentication required")
        return email

    def run(call):
        try:
            return call()
        except ProjectError as exc:
            message = str(exc)
            status = 404 if "project not found" in message else 422
            raise HTTPException(status, message) from exc

    def checked_job_id(value: int | str | None, email: str) -> str | None:
        if value is None:
            return None
        if isinstance(value, bool):
            raise HTTPException(422, "job_id must be a numeric owned job ID")
        raw = str(value)
        if not raw.isdecimal() or int(raw) < 1:
            raise HTTPException(422, "job_id must be a numeric owned job ID")
        numeric = int(raw)
        try:
            store.job(numeric, email)
        except HTTPException as exc:
            if exc.status_code == 404:
                raise HTTPException(422, "job_id must refer to an owned job") from exc
            raise
        return str(numeric)

    def enrich_section(section: dict, email: str) -> dict:
        audio_available = False
        audio_expires: str | None = None
        job_id = section.get("job_id")
        checker = getattr(store, "job_audio_available", None)
        if job_id is not None and callable(checker):
            try:
                job = store.job(int(job_id), email)
            except (TypeError, ValueError, HTTPException):
                job = None
            if isinstance(job, dict) and checker(job):
                audio_available = True
                raw_expires = job.get("audio_expires")
                audio_expires = raw_expires if isinstance(raw_expires, str) else None
        return {**section, "audio_available": audio_available, "audio_expires": audio_expires}

    def enrich_project(project: dict, email: str) -> dict:
        sections = project.get("sections")
        if isinstance(sections, list):
            return {**project, "sections": [enrich_section(section, email) for section in sections]}
        return project

    @router.get("")
    def list_projects(request: Request):
        email = owner(request)
        return [enrich_project(project, email) for project in run(lambda: projects.list_projects(email))]

    @router.post("", status_code=201)
    def create_project(body: ProjectIn, request: Request):
        email = owner(request)
        return enrich_project(run(lambda: projects.create_project(email, body.name)), email)

    @router.get("/v13")
    def list_v13_projects(request: Request):
        return projects.list_v13_projects(owner(request))

    @router.put("/v13/{client_id}")
    def put_v13_project(
        client_id: Annotated[str, Path(pattern=r"^[a-zA-Z0-9_-]{1,80}$")],
        body: V13DeletedProjectIn | V13ProjectIn,
        request: Request,
    ):
        email = owner(request)
        if body.id != client_id:
            raise HTTPException(422, "Project ID mismatch")
        snapshot = body.model_dump(exclude_unset=True, exclude={"baseRevision"})
        try:
            return run(lambda: projects.put_v13_project(email, client_id, snapshot, body.baseRevision))
        except ProjectConflict as exc:
            return JSONResponse({"current": exc.current, "unchanged": exc.unchanged}, status_code=409)

    @router.get("/{project_id}")
    def get_project(project_id: str, request: Request):
        email = owner(request)
        result = run(lambda: projects.get_project(email, project_id))
        if result is None:
            raise HTTPException(404, "Project not found")
        return enrich_project(result, email)

    @router.put("/{project_id}")
    def update_project(project_id: str, body: ProjectIn, request: Request):
        email = owner(request)
        result = run(lambda: projects.update_project(email, project_id, name=body.name))
        if result is None:
            raise HTTPException(404, "Project not found")
        return enrich_project(result, email)

    @router.delete("/{project_id}", status_code=204)
    def delete_project(project_id: str, request: Request):
        if not run(lambda: projects.delete_project(owner(request), project_id)):
            raise HTTPException(404, "Project not found")

    @router.post("/{project_id}/sections", status_code=201)
    def create_section(project_id: str, body: SectionIn, request: Request):
        email = owner(request)
        values = body.model_dump()
        values["job_id"] = checked_job_id(values["job_id"], email)
        return enrich_section(run(lambda: projects.add_section(email, project_id, **values)), email)

    # Register the fixed path before /{section_id}; otherwise "order" is
    # interpreted as a section ID by Starlette's first-match routing.
    @router.put("/{project_id}/sections/order")
    def reorder_sections(project_id: str, body: ReorderIn, request: Request):
        email = owner(request)
        result = run(lambda: projects.reorder_sections(email, project_id, body.section_ids))
        if result is None:
            raise HTTPException(404, "Project not found")
        return [enrich_section(section, email) for section in result]

    @router.put("/{project_id}/sections/{section_id}")
    def update_section(project_id: str, section_id: str, body: SectionIn, request: Request):
        email = owner(request)
        values = body.model_dump()
        values["job_id"] = checked_job_id(values["job_id"], email)
        result = run(lambda: projects.update_section(email, project_id, section_id, **values))
        if result is None:
            raise HTTPException(404, "Project or section not found")
        return enrich_section(result, email)

    @router.delete("/{project_id}/sections/{section_id}", status_code=204)
    def delete_section(project_id: str, section_id: str, request: Request):
        if not run(lambda: projects.delete_section(owner(request), project_id, section_id)):
            raise HTTPException(404, "Project or section not found")

    return router
