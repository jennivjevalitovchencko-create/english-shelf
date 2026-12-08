#!/usr/bin/env python3
"""Подстройка параметров FSRS под журнал ответов (как «Оптимизировать» в Anki).

Запуск (в среде Claude):
  pip install --break-system-packages "fsrs[optimizer]"
  python3 scripts/optimize-fsrs.py /путь/к/english-shelf-data            # только посчитать
  python3 scripts/optimize-fsrs.py /путь/к/english-shelf-data --write    # записать в cards.json settings.w

Читает revlog.json (отменённые ответы пропускает), считает 21 параметр FSRS-6 (py-fsrs Optimizer)
и записывает их в cards.json → settings.w с новым t. Читалка подхватывает их при следующей синхронизации.
"""
import json, sys, time
from datetime import datetime
from pathlib import Path

MIN_REVIEWS = 400  # меньше — параметры будут шумными; Anki тоже советует копить ответы

def main():
    if len(sys.argv) < 2:
        print(__doc__); sys.exit(1)
    data = Path(sys.argv[1]); write = '--write' in sys.argv
    from fsrs import Optimizer, ReviewLog, Rating
    rev = json.loads((data / 'revlog.json').read_text('utf8')) if (data / 'revlog.json').exists() else {}
    entries = sorted((e for e in rev.values() if e and not e.get('undone') and e.get('r') in (1, 2, 3, 4)), key=lambda e: e['at'])
    ids = {}
    logs = []
    for e in entries:
        cid = ids.setdefault(e['cid'], len(ids) + 1)
        at = datetime.fromisoformat(e['at'].replace('Z', '+00:00'))
        logs.append(ReviewLog(card_id=cid, rating=Rating(e['r']), review_datetime=at, review_duration=int(e.get('ms') or 0) or None))
    print(f'Ответов: {len(logs)}, карточек: {len(ids)}')
    if len(logs) < MIN_REVIEWS:
        print(f'Мало данных: нужно хотя бы {MIN_REVIEWS} ответов. Параметры не меняю.'); return
    opt = Optimizer(logs)
    w = [round(float(x), 4) for x in opt.compute_optimal_parameters()]
    print('Параметры FSRS:', w)
    if write:
        p = data / 'cards.json'
        cards = json.loads(p.read_text('utf8')) if p.exists() else {'cards': {}, 'settings': {}}
        s = cards.get('settings') or {}
        s.update({'w': w, 'wAt': datetime.now().isoformat(timespec='seconds'), 'wReviews': len(logs), 't': int(time.time() * 1000)})
        cards['settings'] = s
        p.write_text(json.dumps(cards, ensure_ascii=False, indent=2), 'utf8')
        print('Записано в cards.json → settings.w')

if __name__ == '__main__':
    main()
