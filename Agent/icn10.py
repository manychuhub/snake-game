"""Fictional ICN10 geometry and workspace-scoped projections onto it."""

import json
import os
import re

import ai_workspace
import database as db


FOCUS = 'focus_icn10_model'
FLOOR_RE = re.compile(r'(?<![\w-])(?:F(?:LOOR\s*[-:]?\s*)?([1-4])|([1-4])\s*(?:층|F))(?![0-9])', re.I | re.ASCII)
RACK_RE = re.compile(r'(?<![\w-])(?:RACK[-\s:]*)?([A-D])[-\s]?(\d{1,2})(?![\w-])', re.I | re.ASCII)
ZONE_RE = re.compile(r'(?:\b(?:zone|room)|구역|룸)\s*[:=]\s*([a-z0-9-]{1,32})', re.I)
ALERT_WORDS = re.compile(r'장애|긴급|이상\s*징후|문제|incident|fault|outage|critical', re.I)
VIEW_WORDS = re.compile(r'(?<![a-z0-9])(?:ICN\s*10|3D)(?![a-z0-9])|입체\s*(?:모델|뷰)', re.I)
MOVE_WORDS = re.compile(r'보여|찾아|위치|열어|이동|포커스|확대|show|focus|locate', re.I)
ANY_FLOOR = re.compile(r'(?<![\w-])(?:F(?:LOOR\s*[-:]?\s*)?\d+|\d+\s*층)', re.I | re.ASCII)
SEVERITY_ORDER = {'critical': 0, 'warning': 1, 'normal': 2, 'neutral': 3}


def zone(zone_id, name, kind, x, z, width, depth):
    return {'id': zone_id, 'name': name, 'kind': kind, 'x': x, 'z': z, 'width': width, 'depth': depth}


def make_floor(number, letter, name, plant_name, *, extra_row=False):
    floor_id = f'F{number}'
    zones = [
        zone(f'{letter}-H1', f'{letter} 데이터 홀 1', 'hall', -8.25, -1.2, 14.5, 9.6),
        zone(f'{letter}-H2', f'{letter} 데이터 홀 2', 'hall', 2.2, -1.2, 5.4, 9.6),
        zone(f'{letter}-P1', plant_name, 'plant', 9.35, -1.2, 6.5, 9.6),
        zone(f'{letter}-C1', '공용 통로', 'corridor', -1.35, 4.65, 28, 1.55),
        zone(f'{letter}-S1', '지원 구역', 'support', 5.1, 7.25, 15, 2.75),
    ]
    racks = []
    count = 18 if extra_row else 12
    for index in range(count):
        row, column = divmod(index, 6)
        racks.append({'id': f'{letter}-{index + 1:02}', 'x': -13.7 + column * 2.22, 'z': -4.25 + row * 2.55,
                      'zoneId': f'{letter}-H1'})
    for east, x in enumerate((0.85, 3.45), start=count + 1):
        racks.append({'id': f'{letter}-{east:02}', 'x': x, 'z': -2.9, 'zoneId': f'{letter}-H2'})
    return {'id': floor_id, 'number': number, 'name': name, 'zones': zones, 'racks': racks}


FLOORS = (
    make_floor(1, 'A', '시설·지원층', '전력·UPS 구역'),
    make_floor(2, 'B', '데이터 홀 B', '냉각 설비 구역', extra_row=True),
    make_floor(3, 'C', '데이터 홀 C', '전력 분배 구역', extra_row=True),
    make_floor(4, 'D', '데이터 홀 D', '냉각·지원 구역'),
)
RACKS = {rack['id']: (floor['id'], rack['zoneId']) for floor in FLOORS for rack in floor['racks']}
ZONES = {item['id']: floor['id'] for floor in FLOORS for item in floor['zones']}
FLOOR_IDS = {floor['id'] for floor in FLOORS}


def floor_id(text):
    match = FLOOR_RE.search(text or '')
    return f'F{match[1] or match[2]}' if match else None


def canonical_rack(text):
    match = RACK_RE.search(text or '')
    if match:
        key = f'{match[1].upper()}-{int(match[2]):02}'
        return key if key in RACKS else None
    return None


def rack_aliases():
    """Only explicitly assigned aliases can project arbitrary operational racks."""
    try:
        source = json.loads(os.getenv('SHIFT_BRIDGE_ICN10_RACK_MAP_JSON', '{}'))
    except (ValueError, RecursionError):
        return {}
    if not isinstance(source, dict):
        return {}
    return {key.casefold(): mapped for key, value in source.items()
            if isinstance(value, str) and ai_workspace.redact(key) == key and (mapped := canonical_rack(value))}


def location(target, device, aliases, servers):
    device = device or ''
    original_rack = target.get('rackId')
    server = target.get('serverId', '').casefold()
    rack = aliases.get((original_rack or '').casefold()) or canonical_rack(original_rack or device)
    if rack is None and not original_rack:
        rack = servers.get(server)
    floor = floor_id(device)
    room_match = ZONE_RE.search(device)
    room = room_match[1].upper() if room_match else None
    if rack:
        mapped_floor, mapped_room = RACKS[rack]
        if (floor and floor != mapped_floor) or (room and room in ZONES and room != mapped_room):
            return None, None, None
        return mapped_floor, rack, mapped_room
    if room in ZONES and (not floor or floor == ZONES[room]):
        return ZONES[room], None, room
    if floor in FLOOR_IDS:
        return floor, None, None
    return None, None, None


def clean(value, limit=320):
    return ai_workspace.redact(value).strip()[:limit] if isinstance(value, str) else ''


def work_target(row):
    target = ai_workspace.row_target(row)
    rack = canonical_rack(row['device_id'])
    if rack and not target.get('rackId') and canonical_rack(target.get('serverId')) == rack:
        target.pop('serverId')
    return target


def category(text):
    for key, pattern in (
        ('media', r'와이핑|폐기|저장 매체|wipe|disposal'),
        ('network', r'케이블|스위치|포트|네트워크|switch|cable|link|network'),
        ('memory', r'RAM|DIMM|메모리'),
        ('power', r'PSU|전원|파워|UPS|power'),
        ('disk', r'HDD|SSD|NVMe|디스크|스토리지'),
        ('anomaly', r'이상\s*징후|반복|anomaly'),
    ):
        if re.search(pattern, text, re.I):
            return key
    return 'operation'


def read_media(conn):
    if not db.postgres_enabled() and not conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'dco_work_requests'"
    ).fetchone():
        return []
    return conn.execute("SELECT id, details FROM dco_work_requests WHERE kind = ? ORDER BY id DESC LIMIT 150",
                        ('register_disk_wipe',)).fetchall()


def projected_issue(issue_id, target, placement, status, severity, kind, title, note=''):
    floor, rack, room = placement
    context = {key: value for key, value in target.items()
               if key in ('rackId', 'serverId', 'serialNumber', 'ticketId') and isinstance(value, str)
               and value and ai_workspace.redact(value) == value}
    return {'id': issue_id, 'floorId': floor, 'rackId': rack, 'zoneId': room,
            'status': status, 'severity': severity, 'category': kind,
            'label': title, 'followUp': note,
            'context': {**({'rackId': rack} if rack else {}), **context, 'floorId': floor}}


def workspace_issues():
    aliases = rack_aliases()
    with db.get_connection() as conn:
        rows = conn.execute("""SELECT id, device_id, ticket_no, status, incident_type, priority_tier,
            follow_up, raw_text FROM work_logs ORDER BY id DESC LIMIT 300""").fetchall()
        media = read_media(conn)
    annotated = [(row, work_target(row)) for row in rows]
    server_locations = {}
    for row, target in annotated:
        if (server := target.get('serverId')) and (rack := location(target, row['device_id'], aliases, {})[1]):
            server_locations.setdefault(server.casefold(), rack)

    issues, unmapped, seen = [], 0, set()
    for row, target in annotated:
        if row['incident_type'] == '다음 교대 인계':
            continue
        if (ticket := target.get('ticketId')) and ticket.casefold() in seen:
            continue
        if ticket:
            seen.add(ticket.casefold())
        status = clean(row['status'], 36) or '미지정'
        text = ' '.join(clean(row[key], 450) for key in ('incident_type', 'raw_text', 'follow_up'))
        kind = category(text)
        if status in ('완료', '정상', '복구 완료'):
            severity = 'normal'
        elif status in ('긴급', '장애') or (row['priority_tier'] == 'P1' and status not in ('미지정', '미확인')):
            severity = 'critical'
        elif status in ('미완료', '추가점검', '추가 점검', '대기', '폐기 대기') or kind == 'anomaly':
            severity = 'warning'
        else:
            severity = 'neutral'
        placement = location(target, row['device_id'], aliases, server_locations)
        if not placement[0]:
            unmapped += severity in ('critical', 'warning')
            continue
        label = clean(row['incident_type'], 100)
        issues.append(projected_issue(f'work:{row["id"]}', target, placement, status, severity, kind,
                                      label if label not in ('', '기타', '미확인') else '업무 기록',
                                      clean(row['follow_up']) if row['follow_up'] != '미확인' else ''))

    for row in media:
        try:
            target = json.loads(row['details'])['target']
            if not isinstance(target, dict) or not all(isinstance(value, str) for value in target.values()):
                continue
        except (ValueError, TypeError, KeyError, RecursionError):
            continue
        placement = location(target, target.get('rackId'), aliases, server_locations)
        if not placement[0]:
            unmapped += 1
            continue
        issues.append(projected_issue(f'media:{row["id"]}', target, placement, '와이핑 대기', 'warning',
                                      'media', '와이핑·폐기 증적 초안'))
    return issues, unmapped


def sample_issues():
    return [
        projected_issue('sample:1',
                        {'rackId': 'RACK-A12', 'serverId': 'SRV-021', 'ticketId': 'TT-DEMO-021'},
                        ('F2', 'B-12', 'B-H1'), '장애', 'critical', 'network',
                        '서버 장애', '가상 인계 · 교대 시작 시 장비 상태를 재확인합니다.'),
        projected_issue('sample:2',
                        {'rackId': 'RACK-A12', 'serverId': 'SRV-023', 'ticketId': 'TT-DEMO-023'},
                        ('F3', 'C-04', 'C-H1'), '추가점검', 'warning', 'memory',
                        '교체 메모리 점검', '가상 인계 · 교체 부품을 확인합니다.'),
        projected_issue('sample:3', {}, ('F1', None, 'A-P1'), '대기', 'warning', 'power', 'UPS 정기 점검'),
        projected_issue('sample:4', {'rackId': 'RACK-B03', 'serverId': 'SRV-031', 'ticketId': 'TT-DEMO-031'},
                        ('F4', 'D-03', 'D-H1'), '완료', 'normal', 'power', '전원 점검 완료'),
    ]


def model(sample=False):
    issues, unmapped = (sample_issues(), 0) if sample else workspace_issues()
    return {'buildingId': 'ICN10', 'fictional': True, 'sample': sample,
            'floors': FLOORS, 'issues': issues, 'unmappedCount': unmapped}


def focus_request(message, context, *, sample=False):
    if not VIEW_WORDS.search(message) or not MOVE_WORDS.search(message):
        return None
    floor = floor_id(message)
    rack = canonical_rack(message)
    server = ai_workspace.device_target(message).get('serverId')
    aliases = rack_aliases()
    if rack is None:
        rack = next((value for key, value in aliases.items()
                     if re.search(rf'(?<![\w.-]){re.escape(key)}(?![\w.-])', message, re.I | re.ASCII)), None)
    if not floor and ANY_FLOOR.search(message):
        return ('가상 모델은 1층부터 4층까지 표시합니다.', None)
    if rack and floor and RACKS[rack][0] != floor:
        return ('해당 층에 지정된 가상 랙이 없습니다. 층과 랙 ID를 확인하세요.', None)
    overview = re.search(r'전체\s*층|전\s*층|\boverview\b', message, re.I)
    if not rack and not floor and not server and not overview and not ALERT_WORDS.search(message):
        floor = floor_id(context.get('floorId', ''))
        rack = canonical_rack(context.get('rackId', '')) or aliases.get(context.get('rackId', '').casefold())
    if not rack and (RACK_RE.search(message) or re.search(r'\b[A-Z]-\d+\s*(?:랙|rack)', message, re.I)):
        return ('가상 모델에 등록된 층과 랙 ID를 확인하세요.', None)

    sources = model(sample)
    issues = sources['issues']
    if rack:
        floor = RACKS[rack][0]
        issues = [item for item in issues if item['rackId'] == rack]
    elif floor:
        issues = [item for item in issues if item['floorId'] == floor]
    if server:
        issues = [item for item in issues if item['context'].get('serverId', '').casefold() == server.casefold()]
        if not issues:
            return ('가상 모델에서 해당 서버와 연결된 기록을 찾을 수 없습니다.', None)
    active = [item for item in issues if item['severity'] in ('critical', 'warning')]
    issue = min(active, key=lambda item: SEVERITY_ORDER[item['severity']], default=None)
    if ALERT_WORDS.search(message):
        server_issues = [item for item in active if item['context'].get('serverId')]
        if server_issues and re.search(r'서버|\bserver\b', message, re.I):
            issue = min(server_issues, key=lambda item: SEVERITY_ORDER[item['severity']])
        if issue is None:
            return ('가상 모델에 위치가 연결된 미해결 장애 기록이 없습니다.', None)
        floor, rack = issue['floorId'], issue['rackId']
    elif server and (issue := issue or issues[0]):
        floor, rack = issue['floorId'], issue['rackId']
    target = {'name': FOCUS, 'floorId': floor, 'rackId': rack}
    if issue and (rack == issue['rackId'] or ALERT_WORDS.search(message) or server):
        target['issueId'] = issue['id']
        target['zoneId'] = issue['zoneId']
        if server := issue['context'].get('serverId'):
            target['serverId'] = server
    focus = ' · '.join(value for value in (floor, rack, target.get('serverId')) if value) or '전체 층'
    suffix = f' · 미해결 {len(active)}건' if active else ''
    return (f'ICN10 가상 모델에서 {focus}을(를) 표시합니다{suffix}.', target)
