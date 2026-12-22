"""집필 앱 Gist ↔ 로컬 작업 폴더 도구 (Claude Code가 저녁 처리 때 사용)

사용법:
  python tools/book.py status   # 원격 상태 요약 (요청 수, 잠금 여부)
  python tools/book.py begin    # 받아오기 + 잠금 + work/ 로 풀어놓기
  python tools/book.py finish   # work/ 변경 반영 + 버전 기록 + 올리기 + 잠금 해제
  python tools/book.py abort    # 아무것도 바꾸지 않고 잠금만 해제

work/ 구조 (begin 이후):
  work/book.json            책 정보, 챕터 목록(순서·제목·상태), 메모, 요청, 출처
  work/chapters/<id>.html   챕터 본문 (문단마다 한 줄)
  work/images/<id>.jpg|png  본문에 들어간 사진 (<figure data-img="id">)
  work/_original.json       begin 시점 원본 (finish 비교용 — 수정 금지)
"""
import base64
import json
import os
import re
import subprocess
import sys
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK = os.path.join(ROOT, "work")
CH_DIR = os.path.join(WORK, "chapters")
IMG_DIR = os.path.join(WORK, "images")
GIST_DESC = "집필앱_데이터"
MAX_VERSIONS = 10


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def gh(args, body=None):
    r = subprocess.run(["gh", "api", *args], input=(json.dumps(body) if body is not None else None),
                       capture_output=True, text=True, encoding="utf-8")
    if r.returncode != 0:
        sys.exit(f"gh api 실패: {r.stderr.strip()}")
    return json.loads(r.stdout) if r.stdout.strip() else None


def find_gist():
    for g in gh(["gists?per_page=100"]):
        if g.get("description") == GIST_DESC:
            return g["id"]
    sys.exit("집필앱 Gist가 없습니다. 앱 설정 화면에서 GitHub 연결을 먼저 하세요.")


def read_file(f):
    if not f:
        return None
    if f.get("truncated"):
        with urllib.request.urlopen(f["raw_url"]) as resp:
            return json.loads(resp.read().decode("utf-8"))
    return json.loads(f["content"])


def fetch(gid):
    g = gh([f"gists/{gid}"])
    return read_file(g["files"].get("book_data.json")), read_file(g["files"].get("book_versions.json")) or {}


def push(gid, data, versions):
    gh([f"gists/{gid}", "-X", "PATCH", "--input", "-"], {"files": {
        "book_data.json": {"content": json.dumps(data, ensure_ascii=False, indent=1)},
        "book_versions.json": {"content": json.dumps(versions, ensure_ascii=False)},
    }})


def text_of(html):
    t = re.sub(r"<br\s*/?>", "\n", html or "")
    t = re.sub(r"</t[dh]>\s*(?=<t[dh]>)", " | ", t)
    t = re.sub(r"</(p|h3|tr|caption|figure)>", "\n", t)
    t = re.sub(r"<[^>]+>", "", t)
    for a, b in (("&nbsp;", " "), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", '"'), ("&#39;", "'"), ("&amp;", "&")):
        t = t.replace(a, b)
    return re.sub(r"\n{2,}", "\n", t).strip()


def pretty(html):
    return re.sub(r"(</p>|</h3>|</figure>|</caption>|</tr>|</table>|<table>)", r"\1\n", html or "")


def compact(html):
    return re.sub(r"(</p>|</h3>|</figure>|</caption>|</tr>|</table>|<table>)\s*\n\s*", r"\1", html.strip())


def uid(prefix):
    return prefix + format(int(datetime.now().timestamp() * 1000), "x") + os.urandom(2).hex()


def push_version(versions, cid, content, by):
    lst = versions.get(cid, [])
    if lst and lst[0]["content"] == content:
        return
    versions[cid] = ([{"at": now(), "by": by, "content": content}] + lst)[:MAX_VERSIONS]


def summary(data):
    reqs = data.get("requests", [])
    pending = [r for r in reqs if r.get("status") == "pending"]
    chars = sum(len(text_of(c.get("content", "")).replace("\n", "")) for c in data.get("chapters", []))
    print(f"책: {data['book']['title']}  |  {chars:,}자 (약 {chars / 650:.1f}쪽)")
    print(f"챕터 {len(data.get('chapters', []))}개, 메모 {len(data.get('memos', []))}개, 대기 요청 {len(pending)}건")
    print(f"마지막 저장: {data.get('updatedAt')} ({data.get('updatedBy')})  잠금: {data.get('lock')}")
    for i, c in enumerate(data.get("chapters", []), 1):
        todos = len(re.findall(r"\(\(.*?\)\)", text_of(c.get("content", ""))))
        print(f"  {i:>2}. [{c.get('status')}] {c.get('title')}  ({c['id']})" + (f"  (( )) {todos}개" if todos else ""))
    for r in pending:
        print(f"  - 요청 {r['id']} [{r.get('type')}] 대상={r['target'].get('kind')} {r['target'].get('chapterId') or ''}")


def cmd_status():
    data, _ = fetch(find_gist())
    summary(data)


def fetch_images(data):
    """본문에 쓰인 사진을 work/images/ 로 내려받는다."""
    os.makedirs(IMG_DIR, exist_ok=True)
    used = {i for c in data["chapters"] for i in re.findall(r'<figure data-img="([\w-]+)"', c.get("content", ""))}
    for f in os.listdir(IMG_DIR):
        if os.path.splitext(f)[0] not in used:
            os.remove(os.path.join(IMG_DIR, f))
    have = {os.path.splitext(f)[0] for f in os.listdir(IMG_DIR)}
    for i in sorted(used - have):
        url = (data.get("images", {}).get(i) or {}).get("url") or ""
        if not url.startswith("https://gist.githubusercontent.com/"):
            print(f"  사진 {i}: 아직 올라오지 않음(올린 기기에서 동기화 필요)")
            continue
        try:
            with urllib.request.urlopen(url, timeout=30) as resp:
                m = re.match(r"data:image/(png|jpeg);base64,(.*)$", resp.read().decode("ascii"), re.S)
            with open(os.path.join(IMG_DIR, i + (".png" if m[1] == "png" else ".jpg")), "wb") as f:
                f.write(base64.b64decode(m[2]))
        except Exception as e:
            print(f"  사진 {i}: 내려받기 실패 ({e})")
    if used:
        print(f"사진 {len(used)}장 → work/images/")


def cmd_begin():
    gid = find_gist()
    data, versions = fetch(gid)
    if data.get("lock"):
        sys.exit(f"이미 잠겨 있습니다: {data['lock']}. 이전 작업이 끝나지 않았다면 'abort' 후 다시 시작하세요.")
    stamp = now()
    data["lock"] = {"by": "claude", "at": stamp}
    data["updatedAt"], data["updatedBy"] = stamp, "claude"
    push(gid, data, versions)

    os.makedirs(CH_DIR, exist_ok=True)
    for f in os.listdir(CH_DIR):
        os.remove(os.path.join(CH_DIR, f))
    with open(os.path.join(WORK, "_original.json"), "w", encoding="utf-8") as f:
        json.dump({"gist": gid, "lockStamp": stamp, "data": data, "versions": versions}, f, ensure_ascii=False)
    meta = {k: v for k, v in data.items() if k not in ("chapters", "lock", "updatedAt", "updatedBy")}
    meta["chapters"] = [{"id": c["id"], "title": c["title"], "status": c.get("status", "memo")} for c in data["chapters"]]
    with open(os.path.join(WORK, "book.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    for c in data["chapters"]:
        with open(os.path.join(CH_DIR, c["id"] + ".html"), "w", encoding="utf-8") as f:
            f.write(pretty(c.get("content", "")))
    print("잠금 완료. work/ 에 풀어놓았습니다.\n")
    fetch_images(data)
    summary(data)


def cmd_finish():
    orig = json.load(open(os.path.join(WORK, "_original.json"), encoding="utf-8"))
    gid, base, versions = orig["gist"], orig["data"], orig["versions"]
    remote, _ = fetch(gid)
    if remote.get("updatedAt") != orig["lockStamp"]:
        sys.exit("작업 중에 원격 데이터가 바뀌었습니다(누군가 잠금을 풀고 저장함). 올리지 않았습니다. 사용자에게 확인하세요.")

    meta = json.load(open(os.path.join(WORK, "book.json"), encoding="utf-8"))
    old = {c["id"]: c for c in base["chapters"]}
    chapters, changed = [], []
    for entry in meta.pop("chapters"):
        cid = entry.get("id") or uid("c")
        path = os.path.join(CH_DIR, cid + ".html")
        content = compact(open(path, encoding="utf-8").read()) if os.path.exists(path) else ""
        prev = old.get(cid)
        if prev and prev.get("content", "") != content:
            push_version(versions, cid, prev.get("content", ""), "claude")
            changed.append(entry["title"])
        elif not prev:
            changed.append(entry["title"] + " (새 챕터)")
        same = prev and prev.get("content", "") == content
        chapters.append({"id": cid, "title": entry["title"], "status": entry.get("status", "draft"), "content": content,
                         "updatedAt": prev["updatedAt"] if same else now()})
    kept = {c["id"] for c in chapters}
    order = [c["id"] for c in base["chapters"]]
    for cid, c in old.items():
        if cid not in kept:
            # 지운 챕터는 휴지통으로 (앱에서 복구 가능)
            i = order.index(cid)
            meta.setdefault("trash", []).insert(0, dict(c, deletedAt=now(), prevId=order[i - 1] if i > 0 else None, pos=i))

    data = dict(base)
    data.update(meta)
    data["chapters"] = chapters
    data["lock"] = None
    stamp = now()
    data["updatedAt"] = stamp if stamp != orig["lockStamp"] else stamp[:-1] + "1Z"
    data["updatedBy"] = "claude"
    push(gid, data, versions)
    os.remove(os.path.join(WORK, "_original.json"))
    print("올리기 완료, 잠금 해제.")
    print("바뀐 챕터: " + (", ".join(changed) or "없음"))
    summary(data)


def cmd_abort():
    gid = find_gist()
    data, versions = fetch(gid)
    data["lock"] = None
    data["updatedAt"], data["updatedBy"] = now(), "claude"
    push(gid, data, versions)
    p = os.path.join(WORK, "_original.json")
    if os.path.exists(p):
        os.remove(p)
    print("잠금 해제 (변경 없음).")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    cmds = {"status": cmd_status, "begin": cmd_begin, "finish": cmd_finish, "abort": cmd_abort}
    if len(sys.argv) < 2 or sys.argv[1] not in cmds:
        sys.exit(__doc__)
    cmds[sys.argv[1]]()
