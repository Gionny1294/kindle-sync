"""Objects, photo stands and mixed item positions on a personal shelf."""
import base64
import binascii
import contextlib
import io
import time
import uuid

from PIL import Image, ImageOps

from app import core as c

PRESETS={'plant','bricks','bookend','globe','hourglass','lamp',
         'brick-reader','brick-daisies','brick-blue','brick-yellow',
         'candle-stone','candle-kronsangare','candle-ceramic','candle-brass'}
SHELF_DECORATIONS={'warm','christmas','garland'}


def case_exists(db,case_id):
    return isinstance(case_id,str) and (not case_id or bool(db.execute(
        'SELECT 1 FROM reading_shelves WHERE id=?',(case_id,)).fetchone()))


def photo(value):
    if not isinstance(value,str) or len(value)>3_000_000:
        raise ValueError('Scegli una foto più piccola.')
    try:
        raw=base64.b64decode(value,validate=True)
        with Image.open(io.BytesIO(raw),formats=['JPEG','WEBP','PNG']) as source:
            width,height=source.size
            if not width or not height or width*height>3_000_000:
                raise ValueError('Scegli una foto più piccola.')
            source.load()
            image=ImageOps.exif_transpose(source).convert('RGB')
            image.thumbnail((760,760),Image.Resampling.LANCZOS)
            result=io.BytesIO()
            image.save(result,'WEBP',quality=86,method=4)
            return result.getvalue()
    except (OSError,binascii.Error,Image.DecompressionBombError) as exc:
        raise ValueError('Formato della foto non valido.') from exc


def save(body):
    operation=body.get('operation')
    if operation in ('delete','resize'):
        identifier=body.get('id')
        if not isinstance(identifier,str):
            raise ValueError('Richiesta non valida.')
        with c.transaction() as db:
            if not db.execute('SELECT 1 FROM reading_shelf_objects WHERE id=?',(identifier,)).fetchone():
                raise ValueError('Oggetto non disponibile.')
            if operation=='delete':
                db.execute('DELETE FROM reading_shelf_objects WHERE id=?',(identifier,))
                db.execute('DELETE FROM reading_shelf_layout WHERE item=?',('object:'+identifier,))
            else:
                size=body.get('size')
                if type(size) is not int or not 50<=size<=140 or size%5:
                    raise ValueError('Dimensione non valida.')
                db.execute('INSERT INTO reading_shelf_object_sizes VALUES (?,?) ON CONFLICT(id) DO UPDATE SET size=excluded.size',
                           (identifier,size))
        return {'ok':True}
    if operation!='add':
        raise ValueError('Richiesta non valida.')
    kind,case_id=body.get('kind'),body.get('case_id')
    if not isinstance(kind,str) or kind not in PRESETS|{'photo'}:
        raise ValueError('Scegli un oggetto o una foto.')
    name=body.get('name','')
    if not isinstance(name,str) or len(name.strip())>100:
        raise ValueError('Nome della foto non valido.')
    image=photo(body.get('photo')) if kind=='photo' else b''
    with c.transaction() as db:
        if not case_exists(db,case_id):
            raise ValueError('Libreria non disponibile.')
        identifier=uuid.uuid4().hex
        db.execute('INSERT INTO reading_shelf_objects VALUES (?,?,?,?,?,?,?)',
                   (identifier,case_id,name.strip(),kind,image,uuid.uuid4().hex,time.time()))
    return {'id':identifier}


def photo_data(identifier):
    with contextlib.closing(c.connect()) as db:
        row=db.execute("SELECT image FROM reading_shelf_objects WHERE id=? AND kind='photo'",(identifier,)).fetchone()
    return row['image'] if row else None


def ordered_layout(db,case_id,books):
    available=['book:'+entry for entry in books]
    available.extend('object:'+row['id'] for row in db.execute(
        'SELECT id FROM reading_shelf_objects WHERE case_id=? ORDER BY created,id',(case_id,)))
    return apply_positions(available,[row['item'] for row in db.execute(
        'SELECT item FROM reading_shelf_layout WHERE case_id=? ORDER BY position,item',(case_id,))])


def apply_positions(available,positions):
    allowed=set(available)
    visible=[item for item in positions if item in allowed or item.startswith(('shelf:','decor:'))]
    known=set(visible)
    return visible+[item for item in available if item not in known]


def snapshot(db,cases,unsorted):
    objects={}
    layouts={}
    for row in db.execute('''SELECT o.id,o.case_id,o.name,o.kind,o.revision,COALESCE(s.size,100) AS size
                            FROM reading_shelf_objects o LEFT JOIN reading_shelf_object_sizes s ON o.id=s.id
                            ORDER BY o.created,o.id'''):
        identifier=row['id']
        kind=row['kind']
        objects.setdefault(row['case_id'],[]).append({
            'id':identifier,'kind':kind,'name':row['name'],'size':row['size'],
            'url':f"/api/shelf-objects/{identifier}/photo?v={row['revision']}" if kind=='photo'
                  else f'/static/editorial/objects/{kind}.webp'})
    overrides={}
    for row in db.execute('SELECT case_id,item FROM reading_shelf_layout ORDER BY case_id,position,item'):
        overrides.setdefault(row['case_id'],[]).append(row['item'])
    for case_id,books in [('',unsorted),*((case['id'],case['books']) for case in cases)]:
        available=['book:'+identifier for identifier in books]
        available.extend('object:'+item['id'] for item in objects.get(case_id,[]))
        layouts[case_id]=apply_positions(available,overrides.get(case_id,[]))
    return objects,layouts


def write_layout(db,case_id,items):
    db.execute('DELETE FROM reading_shelf_layout WHERE case_id=?',(case_id,))
    db.executemany('INSERT INTO reading_shelf_layout VALUES (?,?,?)',
                   ((case_id,item,index) for index,item in enumerate(items)))


def add_shelf(db,case_id,books):
    marker='shelf:'+uuid.uuid4().hex
    write_layout(db,case_id,[*ordered_layout(db,case_id,books),marker])
    return {'id':marker}


def read_rows(db,case_id,books,rows,*indices):
    if (not isinstance(rows,list) or any(type(index) is not int or not 0<=index<len(rows) for index in indices)
        or any(not isinstance(row,list) or not all(isinstance(item,str) for item in row) for row in rows)):
        raise ValueError('Posizione non valida.')
    ordered=ordered_layout(db,case_id,books)
    entries=[item for row in rows for item in row]
    if (any(not row for row in rows[1:]) or entries!=ordered[:len(entries)]
        or any(item.startswith('shelf:') for row in rows for item in row[1:])):
        raise ValueError('Il ripiano è cambiato. Riprova a spostare.')
    clean=[[item for item in row if not item.startswith('shelf:')] for row in rows]
    if any(item.startswith('decor:') for row in clean for item in row[1:]):
        raise ValueError('Il ripiano è cambiato. Riprova a spostare.')
    return clean,ordered[len(entries):]


def write_rows(db,case_id,rows,rest):
    result=[]
    for index,row in enumerate(rows):
        if index:
            result.append('shelf:'+uuid.uuid4().hex)
        result.extend(row)
    if rest and not rest[0].startswith('shelf:'):
        result.append('shelf:'+uuid.uuid4().hex)
    write_layout(db,case_id,result+rest)


def move_shelf(db,case_id,books,body):
    source,target=body.get('from'),body.get('to')
    rows,rest=read_rows(db,case_id,books,body.get('rows'),source,target)
    if source!=target:
        rows.insert(target,rows.pop(source))
        write_rows(db,case_id,rows,rest)
    return {'ok':True}


def decorate_shelf(db,case_id,books,body):
    kind=body.get('decoration')
    if not isinstance(kind,str) or (kind and kind not in SHELF_DECORATIONS):
        raise ValueError('Decorazione non valida.')
    target=body.get('index')
    rows,rest=read_rows(db,case_id,books,body.get('rows'),target)
    row=[item for item in rows[target] if not item.startswith('decor:')]
    if kind:
        row.insert(0,'decor:'+kind+':'+uuid.uuid4().hex)
    rows[target]=row
    write_rows(db,case_id,rows,rest)
    return {'ok':True}


def move(db,body):
    from app.reading_shelves import ordered_ids
    source,target=body.get('case_id'),body.get('target_case')
    item,adjacent=body.get('item'),body.get('adjacent')
    after=body.get('after')
    if not case_exists(db,source) or not case_exists(db,target) or not isinstance(item,str) or not item.startswith(('book:','object:')):
        raise ValueError('Libreria o oggetto non disponibile.')
    if (adjacent is not None and not isinstance(adjacent,str)) or not isinstance(after,bool):
        raise ValueError('Posizione non valida.')
    original=ordered_layout(db,source,ordered_ids(db,source))
    destination=original.copy() if source==target else ordered_layout(db,target,ordered_ids(db,target))
    if item not in original or (adjacent is not None and (adjacent not in destination or adjacent==item)):
        raise ValueError('Il ripiano è cambiato. Riprova a spostare.')
    if source!=target:
        kind,identifier=item.split(':',1)
        if kind=='book':
            others=db.execute('SELECT count(*) FROM reading_shelf_books WHERE entry_id=? AND shelf_id!=?',
                              (identifier,source)).fetchone()[0]
            if not target and others:
                raise ValueError('Il libro è in più librerie. Usa Scegli librerie per toglierlo da tutte.')
            db.execute('DELETE FROM reading_shelf_books WHERE entry_id=? AND shelf_id=?',(identifier,source))
            db.execute('DELETE FROM reading_shelf_order WHERE entry_id=? AND case_id=?',(identifier,source))
            if target:
                db.execute('INSERT OR IGNORE INTO reading_shelf_books VALUES (?,?)',(target,identifier))
        else:
            db.execute('UPDATE reading_shelf_objects SET case_id=? WHERE id=?',(target,identifier))
        original.remove(item)
        write_layout(db,source,original)
    if item in destination:
        destination.remove(item)
    offset=destination.index(adjacent)+int(after) if adjacent is not None else len(destination)
    destination.insert(offset,item)
    write_layout(db,target,destination)
    return {'ok':True}
