from typing import Optional

from pydantic import BaseModel, Field


class Source(BaseModel):
    title: str
    url: str
    excerpt: str


class RelatedSpot(BaseModel):
    id: str
    name: str


class ChatContext(BaseModel):
    month: Optional[int] = Field(default=None, ge=1, le=12)
    location_id: Optional[str] = None
    location_name: Optional[str] = None


class ChatRequest(BaseModel):
    message: str = Field(min_length=1)
    context: Optional[ChatContext] = None


class ChatResponse(BaseModel):
    answer: str
    sources: list[Source]
    related_spots: Optional[list[RelatedSpot]] = None
