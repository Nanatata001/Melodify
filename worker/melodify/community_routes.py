"""Routes for public score discovery and note-level community feedback."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict

from .community import CommunityError, CommunityStore


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PublishIn(_Body):
    client_project_id: str
    title: str
    instrument: str
    display_name: str
    snapshot: dict[str, Any]


class SuggestionIn(_Body):
    section_id: str
    note_id: int
    proposed: dict[str, Any]
    reason: str
    display_name: str | None = None


class ProfileIn(_Body):
    display_name: str


def create_community_router(community: CommunityStore) -> APIRouter:
    router = APIRouter(tags=["community"])

    def owner(request: Request) -> str:
        email = getattr(request.state, "user_email", None)
        if not isinstance(email, str) or not email.strip():
            raise HTTPException(401, "Authentication required")
        return email.strip().lower()

    def run(call):
        try:
            return call()
        except CommunityError as exc:
            raise HTTPException(422, str(exc)) from exc

    def no_store(response: Response) -> None:
        response.headers["Cache-Control"] = "no-store, private"
        response.headers["Pragma"] = "no-cache"
        response.headers["Referrer-Policy"] = "no-referrer"

    @router.get("/api/community/projects")
    def public_projects(response: Response, request: Request, q: str = Query("", max_length=80),
                        instrument: str | None = None, sort: Literal["recent", "liked"] = "recent",
                        limit: int = Query(30, ge=1, le=50), offset: int = Query(0, ge=0)):
        no_store(response)
        actor = getattr(request.state, "user_email", None)
        return run(lambda: community.list_public(actor=actor, query=q, instrument=instrument, sort=sort, limit=limit, offset=offset))

    @router.get("/api/community/projects/{publication_id}")
    def public_project(publication_id: str, response: Response, request: Request):
        no_store(response)
        actor = getattr(request.state, "user_email", None)
        result = community.get_public(publication_id, actor)
        if result is None:
            raise HTTPException(404, "Public project not found")
        return result

    @router.put("/api/community/profile")
    def save_profile(body: ProfileIn, request: Request, response: Response):
        no_store(response)
        return run(lambda: community.set_profile(owner(request), body.display_name))

    @router.get("/api/community/profile")
    def get_profile(request: Request, response: Response):
        no_store(response)
        return run(lambda: community.get_profile(owner(request)))

    @router.put("/api/community/projects")
    def publish(body: PublishIn, request: Request, response: Response):
        no_store(response)
        try:
            return community.publish(owner(request), body.client_project_id, body.title,
                                     body.instrument, body.display_name, body.snapshot)
        except CommunityError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.delete("/api/community/projects/{publication_id}", status_code=204)
    def unpublish(publication_id: str, request: Request, response: Response):
        no_store(response)
        if not community.unpublish(owner(request), publication_id):
            raise HTTPException(404, "Public project not found")

    @router.post("/api/community/projects/{publication_id}/like")
    def like(publication_id: str, request: Request, response: Response):
        no_store(response)
        result = community.set_like(owner(request), publication_id, True)
        if result is None:
            raise HTTPException(404, "Public project not found")
        return result

    @router.delete("/api/community/projects/{publication_id}/like")
    def unlike(publication_id: str, request: Request, response: Response):
        no_store(response)
        result = community.set_like(owner(request), publication_id, False)
        if result is None:
            raise HTTPException(404, "Public project not found")
        return result

    @router.post("/api/community/projects/{publication_id}/suggestions", status_code=201)
    def suggest(publication_id: str, body: SuggestionIn, request: Request, response: Response):
        no_store(response)
        email = owner(request)
        if body.display_name:
            run(lambda: community.set_profile(email, body.display_name))
        result = run(lambda: community.create_suggestion(email, publication_id, body.section_id,
                                                          body.note_id, body.proposed, body.reason))
        if result is None:
            raise HTTPException(404, "Public project not found")
        return result

    @router.get("/api/community/projects/{publication_id}/suggestions")
    def suggestions(publication_id: str, request: Request, response: Response,
                    status: Literal["pending", "accepted", "rejected", "all"] = "pending"):
        no_store(response)
        result = run(lambda: community.list_suggestions(owner(request), publication_id, status))
        if result is None:
            raise HTTPException(404, "Public project not found")
        return result

    @router.post("/api/community/projects/{publication_id}/suggestions/{suggestion_id}/accept")
    def accept(publication_id: str, suggestion_id: str, request: Request, response: Response):
        no_store(response)
        try:
            result = community.review_suggestion(owner(request), publication_id, suggestion_id, True)
        except CommunityError as exc:
            code = 409 if "changed since" in str(exc) or "already been reviewed" in str(exc) else 422
            raise HTTPException(code, str(exc)) from exc
        if result is None:
            raise HTTPException(404, "Suggestion not found")
        return result

    @router.post("/api/community/projects/{publication_id}/suggestions/{suggestion_id}/reject")
    def reject(publication_id: str, suggestion_id: str, request: Request, response: Response):
        no_store(response)
        try:
            result = community.review_suggestion(owner(request), publication_id, suggestion_id, False)
        except CommunityError as exc:
            code = 409 if "already been reviewed" in str(exc) else 422
            raise HTTPException(code, str(exc)) from exc
        if result is None:
            raise HTTPException(404, "Suggestion not found")
        return result

    return router
