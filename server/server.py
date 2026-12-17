#!/usr/bin/env python3
"""ThầnBài AI API: Claude via Hermes (Hoon's subscription). stdlib only.

POST /api/advice     {game, state}            -> {text}
POST /api/report     {rounds, stats}          -> {text}
POST /api/read-cards {image: dataURL jpeg}    -> {cards:[codes], text}
GET  /api/health
"""
import argparse, base64, json, os, re, subprocess, sys, tempfile, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERMES = os.environ.get("HERMES_BIN", os.path.expanduser("~/.local/bin/hermes"))
MODEL = os.environ.get("CLAUDE_MODEL", "claude-sonnet-5-5")
AI_TIMEOUT = int(os.environ.get("AI_TIMEOUT", "120"))
FAKE = os.environ.get("FAKE_LLM") == "1"
ORIGINS = {"https://thanbai.tanninh.id.vn", "http://127.0.0.1:8112", "http://localhost:8112"}
PER_IP_DAY = int(os.environ.get("PER_IP_DAY", "40"))
GLOBAL_DAY = int(os.environ.get("GLOBAL_DAY", "200"))
TMP = os.path.join(tempfile.gettempdir(), "thanbai-api")
os.makedirs(TMP, exist_ok=True)
SEM = threading.Semaphore(2)
_lock = threading.Lock()
_usage = {"day": "", "ip": {}, "all": 0}

CODE_RE = re.compile(r"\b(10|[2-9TJQKA])([SHDC])\b", re.I)

STYLE = ("Bạn là trợ lý phân tích bài cho một đồ án học thuật về xác suất, người dùng chơi vui với bạn bè. "
         "Trả lời bằng tiếng Việt đời thường, ngắn gọn, không dùng thuật ngữ khó mà không giải thích. "
         "Chỉ dựa trên các con số được cung cấp (đã tính chính xác bằng máy), không tự bịa số mới, và đọc kỹ tên từng trường để dùng số đúng nghĩa "
         "(tỉ lệ thắng khác xác suất ra lá; lá trong danh sách 'lên ngay bộ' là đã thành bộ, không phải 'tiến gần'). "
         "Không bàn chuyện cá cược tiền. Dùng gạch đầu dòng, tối đa khoảng 150 chữ trừ khi được yêu cầu báo cáo.")


def log(*a):
    sys.stderr.write(time.strftime("%H:%M:%S ") + " ".join(str(x) for x in a) + "\n")


def run_llm(prompt, image=None):
    if FAKE:
        if image:
            return "AH KH QH JH 10H"
        return "- (giả lập) Gợi ý: bài khá mạnh, nên theo.\n- Lý do: tỉ lệ thắng cao hơn mức trung bình."
    cmd = [HERMES, "chat", "-Q", "-q", prompt, "--oneshot", "--provider", "anthropic", "-m", MODEL,
           "-t", "todo", "--ignore-rules"]
    if image:
        cmd += ["--image", image]
    env = dict(os.environ)
    env["PATH"] = os.path.expanduser("~/.local/bin") + ":" + env.get("PATH", "/usr/local/bin:/usr/bin:/bin")
    for attempt in range(2):
        r = subprocess.run(cmd, cwd=TMP, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True,
                           timeout=AI_TIMEOUT)
        out = (r.stdout or "").strip()
        out = re.sub(r"\n*session_id:\s*\S+\s*$", "", out).strip()
        if r.returncode == 0 and out and not out.startswith("Provider said"):
            return out
        log("hermes fail", attempt, r.returncode, (r.stderr or out)[-300:])
        time.sleep(2)
    raise ApiError(502, "AI đang bận hoặc lỗi, thử lại sau ít phút.")


class ApiError(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code, self.msg = code, msg


def clip(s, n):
    s = str(s)
    return s if len(s) <= n else s[:n] + "…"


def check_quota(ip):
    day = time.strftime("%Y-%m-%d")
    with _lock:
        if _usage["day"] != day:
            _usage.update(day=day, ip={}, all=0)
        if _usage["all"] >= GLOBAL_DAY:
            raise ApiError(429, "Hôm nay AI đã dùng hết lượt chung, mai thử lại nhé.")
        if _usage["ip"].get(ip, 0) >= PER_IP_DAY:
            raise ApiError(429, f"Mỗi máy được hỏi AI {PER_IP_DAY} lần/ngày. Mai thử lại nhé.")
        _usage["ip"][ip] = _usage["ip"].get(ip, 0) + 1
        _usage["all"] += 1


def advice(body):
    game = body.get("game")
    st = json.dumps(body.get("state") or {}, ensure_ascii=False)
    if len(st) > 6000:
        raise ApiError(413, "Dữ liệu quá dài")
    q = clip(body.get("question") or "", 300)
    if game == "poker":
        task = ("Đây là tình huống Poker Texas Hold'em và các con số máy đã tính (tỉ lệ thắng/hoà/thua, khả năng lên bộ, "
                "các lá giúp mạnh lên). Hãy giải thích bài này mạnh hay yếu, nên theo/tố/bỏ ở mức nào và vì sao, "
                "nêu 1-2 lá cần chờ. Nếu số người chơi đông, nhắc rằng tỉ lệ thắng giảm.")
    elif game == "xidach":
        task = ("Đây là ván Xì dách và các con số máy đã tính (xác suất quắc khi rút, so sánh dằn và rút 1 lá, đếm bài Hi-Lo). "
                "Giải thích nên rút hay dằn và vì sao, theo đúng luật được ghi trong dữ liệu.")
    else:
        raise ApiError(400, "Trò chơi không hợp lệ")
    prompt = f"{STYLE}\n\n{task}\n\nDữ liệu (JSON):\n{st}\n"
    if q:
        prompt += f"\nCâu hỏi thêm của người dùng: {q}\n"
    return {"text": run_llm(prompt)}


def report(body):
    rounds = body.get("rounds") or []
    if not isinstance(rounds, list) or len(rounds) < 2:
        raise ApiError(400, "Cần ít nhất 2 ván trong sổ")
    rounds = rounds[-120:]
    slim = []
    for r in rounds:
        slim.append({
            "van": r.get("id"), "nguoi": [clip(n, 20) for n in (r.get("names") or [])][:10],
            "toi": r.get("heroSeat"), "bai": r.get("hands"), "chung": r.get("board"),
        })
    data = json.dumps({"van": slim, "thong_ke_may_tinh": body.get("stats") or {}}, ensure_ascii=False)
    if len(data) > 60000:
        raise ApiError(413, "Sổ quá dài")
    prompt = (f"{STYLE}\n\nĐây là sổ ghi bài nhiều ván Poker của một nhóm bạn (mã lá: 2..10,J,Q,K,A + S bích, H cơ, D rô, C chuồn; "
              "'bai' là bài từng người theo thứ tự chỗ ngồi, [] là úp không lật; 'toi' là chỗ của người dùng), "
              "kèm thống kê máy đã tính sẵn (AI nhớ bài đoán trúng bao nhiêu so với đoán mò, p-value, độ dính cụm khi xào). "
              "Viết BÁO CÁO ĐỒ ÁN ngắn (tối đa ~400 chữ) dạng markdown với các mục: "
              "1) Tóm tắt dữ liệu; 2) Bài có được xào kỹ không (dựa trên thống kê, giải thích p-value bằng lời thường); "
              "3) 'AI nhớ bài' có chính xác không và vì sao; 4) Điều thú vị khác thấy trong dữ liệu (tay mạnh nhất, ai hay có đôi...) "
              "chỉ khi số liệu đủ; 5) Kết luận và cách thu thêm dữ liệu cho chắc. Nói rõ khi dữ liệu còn ít. "
              "Nếu dữ liệu có cờ 'mau' thì đây là dữ liệu mẫu máy tạo.\n\n"
              f"Dữ liệu:\n{data}\n")
    return {"text": run_llm(prompt)}


def read_cards(body):
    img = body.get("image") or ""
    m = re.match(r"^data:image/(jpeg|png|webp);base64,(.+)$", img, re.S)
    if not m:
        raise ApiError(400, "Ảnh không hợp lệ")
    raw = base64.b64decode(m.group(2), validate=False)
    if len(raw) > 3_000_000:
        raise ApiError(413, "Ảnh quá lớn")
    path = os.path.join(TMP, f"{uuid.uuid4().hex}.{m.group(1).replace('jpeg', 'jpg')}")
    with open(path, "wb") as f:
        f.write(raw)
    try:
        prompt = ("Trong ảnh có các lá bài Tây đang lật ngửa. Liệt kê MỌI lá nhìn thấy rõ số và chất. "
                  "Trả về đúng 1 dòng gồm các mã cách nhau dấu cách, mã = số (2-10, J, Q, K, A) + chất (S bích, H cơ, D rô, C chuồn), "
                  "ví dụ: AH 10S QD 3C. Lá không chắc chắn thì bỏ qua. Không thấy lá nào thì trả về NONE. Không viết gì khác.")
        out = run_llm(prompt, path)
    finally:
        try:
            os.remove(path)
        except OSError:
            pass
    cards = []
    for r, s in CODE_RE.findall(out.upper()):
        c = ("10" if r in ("10", "T") else r) + s
        if c not in cards:
            cards.append(c)
    return {"cards": cards[:20], "text": clip(out, 200)}


ROUTES = {"/api/advice": advice, "/api/report": report, "/api/read-cards": read_cards}


class H(BaseHTTPRequestHandler):
    server_version = "thanbai-api"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *a):
        sys.stderr.write("%s %s\n" % (self.ip(), fmt % a))

    def ip(self):
        return self.headers.get("CF-Connecting-IP") or self.client_address[0]

    def cors(self):
        o = self.headers.get("Origin")
        if o in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", o)
            self.send_header("Vary", "Origin")

    def send_json(self, code, obj):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        if self.path.split("?")[0] == "/api/health":
            return self.send_json(200, {"ok": True, "model": MODEL, "fake": FAKE})
        self.send_json(404, {"error": "Không có"})

    def do_POST(self):
        fn = ROUTES.get(self.path.split("?")[0])
        try:
            if not fn:
                raise ApiError(404, "Không có")
            o = self.headers.get("Origin")
            if o and o not in ORIGINS:
                raise ApiError(403, "Nguồn không được phép")
            n = int(self.headers.get("Content-Length") or 0)
            if n > 4_500_000:
                raise ApiError(413, "Dữ liệu quá lớn")
            body = json.loads(self.rfile.read(n) or b"{}")
            check_quota(self.ip())
            if not SEM.acquire(timeout=60):
                raise ApiError(503, "AI đang bận, thử lại sau.")
            try:
                t0 = time.time()
                res = fn(body)
                log(self.path, f"{time.time() - t0:.1f}s")
            finally:
                SEM.release()
            self.send_json(200, res)
        except ApiError as e:
            self.send_json(e.code, {"error": e.msg})
        except subprocess.TimeoutExpired:
            self.send_json(504, {"error": "AI trả lời quá lâu, thử lại nhé."})
        except (ValueError, json.JSONDecodeError):
            self.send_json(400, {"error": "Dữ liệu không hợp lệ"})
        except Exception as e:  # noqa
            log("ERR", repr(e))
            self.send_json(500, {"error": "Lỗi máy chủ"})


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8102)
    a = ap.parse_args()
    log("thanbai-api on", a.port, "model", MODEL, "fake" if FAKE else "")
    ThreadingHTTPServer(("127.0.0.1", a.port), H).serve_forever()
