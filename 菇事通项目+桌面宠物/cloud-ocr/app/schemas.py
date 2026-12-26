"""FastAPI 请求/响应模型（与 Windows 实例同一份契约）。"""

from typing import List, Optional

from pydantic import BaseModel, Field


class OcrOptions(BaseModel):
    """``POST /ocr`` 的可选参数。"""

    #: 是否返回结构化行（含坐标框）
    return_lines: bool = True
    #: 行拼接符，用于生成 ``text``
    join: str = "\n"
    #: 单次请求可覆盖的长边上限（None = 使用服务默认）
    max_side: Optional[int] = None


class OcrRequest(BaseModel):
    """``POST /ocr`` 请求体。

    ``image`` 支持 ``data:image/png;base64,...`` 形式的 dataURL 或裸 base64 字符串。
    故意设为可选：缺省由业务层返回 400 ``missing_image``（而非框架 422）。
    """

    image: Optional[str] = None
    options: Optional[OcrOptions] = None


class OcrRawRequest(BaseModel):
    """``POST /ocr/raw`` 请求体（调试用，返回 RapidOCR 原始输出）。"""

    image: Optional[str] = None
    max_side: Optional[int] = None


class OcrLine(BaseModel):
    """单行识别结果。"""

    text: str = ""
    score: float = 0.0
    #: 四点坐标框 [[x1,y1],[x2,y2],[x3,y3],[x4,y4]]
    box: List[List[float]] = Field(default_factory=list)
