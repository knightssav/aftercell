"""Audit the published counts without downloading any workbook data (Python 3.10+)."""
from collections import Counter
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'results'

def read(name):
    return json.loads((DATA/(name+'.json')).read_text())

def frozen():
    for name in ('engine','reader'):
        for line in (DATA/(name+'.sha256')).read_text().splitlines():
            digest, path = line.split(None,1)
            assert hashlib.sha256((ROOT.parent/path).read_bytes()).hexdigest()==digest,path
    print('Frozen engine, reader, primary study scripts and protocol match.')

def totals(split, policy):
    result = read(split+'.'+policy)
    c = Counter()
    by_corpus = {k: Counter() for k in result['corpora']}
    for name,values in result['workbooks'].items():
        v=Counter(values)
        assert v['passed'] <= v['original']
        assert sum(v[k] for k in ['passed','edit_miss','on_constant','unverified',
            'stale_or_different_cache','replay_miss','uninformative']) == v['attempts'],name
        c.update(v)
        by_corpus[name.split('/')[0]].update(v)
        c.update(books=1,books_with_attempts=int(v['attempts']>0),books_with_numeric_formulas=int(v['original']>0))
    assert c==Counter(result['all'])
    assert len(result['workbooks'])==211
    for k,v in by_corpus.items():
        assert v==Counter(result['corpora'][k])
    print(f"{split} {policy}: {c['passed']:,} of {c['attempts']:,} proposals "
          f"({c['passed']/c['attempts']:.1%}), {c['passed']/c['original']:.1%} coverage.")
    return result

def xlsx(primary):
    ref=primary['workbooks']
    native = read('native')
    totals=Counter()
    available=set()
    keys = ['original','attempts','passed','checks','on_constant','edit_miss','unverified','pending']
    for book in native['workbooks']:
        name='verified/'+book['task']
        assert name not in available
        available.add(name)
        c=Counter()
        for sheet in book.get('sheets',[]): c.update(sheet.get('counts',{}))
        for k in keys:
            assert ref[name].get(k,0)==c[k],(name,k)
        totals.update(c)
    assert available=={k for k in ref if k.startswith('verified/')}
    for k in keys: assert totals[k]==native['summary'][k]
    print(f"Independent and production counts agree on {len(available)} XLSX files for all eight core metrics.")

def image_counts():
    for group,n,expected in [('images',9,[258,0,0,0]),('calc',8,[355,22,2,0]),('fresh',12,[534,48,12,1])]:
        a=read(group+'.first')
        b=read(group+'.vote')
        assert len(a)==len(b)==n
        assert [(i['file'],i['numeric']) for i in a]==[(i['file'],i['numeric']) for i in b]
        stats=[sum(i.get(k,0) for i in data) for data,k in [(b,'numeric'),(a,'missed'),(b,'missed'),(b,'missedUnflagged')]]
        assert stats[:3]==expected[:3],stats
        if group=='fresh': assert stats[3]==expected[3]
        print(f"{group}: {n} renders, {stats[1]} to {stats[2]} misses / {stats[0]} numeric cells. Unflagged: {stats[3]}.")

def main():
    if not __debug__: raise RuntimeError('Run without -O so checks are enabled.')
    frozen()
    for p in ('conservative','permissive'):
        dev=totals('dev',p)
        test=totals('test',p)
        assert not set(dev['workbooks']).intersection(test['workbooks'])
    main=read('test.conservative')
    xlsx(main)
    assert sum(w.get('passed',0)>0 for w in main['workbooks'].values())==13
    assert main['workbooks']['verified/341-40']['on_constant']==2100
    twins=read('synthetic.fresh')['twins']
    reversed_run=read('answer-sensitivity')
    assert twins['answerThenEditPassed']==reversed_run['correctAnswerPasses']+reversed_run['fallbackPasses']
    assert twins['questionAndEditPassed']==reversed_run['asked']==996
    assert reversed_run['reversedAnswerPasses']==0
    print("Scripted correct answers only. No human trials. Reversals passed zero answered cases.")
    image_counts()
    calc=read('calc-comparison')
    for c in calc['comparisons']:
        assert c['gap']==abs(c['percent']-c['flat'])
    assert calc['assertion_after_price_edit'][1:] == ['Operator assertion','=D2*0.1','=B2*5',1200,800,400]
    print('The published totals reconcile. See README.md to repeat the experiments.')

if __name__=='__main__': main()
