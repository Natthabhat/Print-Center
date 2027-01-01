import contextlib, io, pathlib, tempfile, unittest, uuid, zipfile
from unittest.mock import patch
from model_library import ModelLibrary,filename,identifier,fields

class LibraryTests(unittest.TestCase):
 def test_identifiers_cannot_escape_storage(self):
  for value in ('../x','/etc/passwd',None,'a'*36):
   with self.assertRaises(ValueError):identifier(value)
  key=str(uuid.uuid4());self.assertEqual(identifier(key),key)
 def test_models_and_sliced_files_supported(self):
  for value in ('part.stl','part.obj','part.STEP','plate.3mf','print.gcode.3mf','ไทย.gcode'):
   self.assertEqual(filename(value),value)
 def test_bad_filenames_rejected(self):
  for value in ('../part.stl','a\\part.stl','.hidden.stl','bad\n.stl','script.html','x".gcode'):
   with self.assertRaises(ValueError):filename(value)
 def test_metadata_limits(self):
  self.assertEqual(fields({'title':' Bracket ','tags':['PETG','PETG']})[:3],('Bracket','',['PETG']))
  for data in ({'title':''},{'title':'x','tags':'bad'},{'title':'x','printer_profile':'other'},{'title':'x','notes':'x'*10001}):
   with self.assertRaises(ValueError):fields(data)
 def test_unconfigured_db_does_not_fall_back_to_local_file(self):
  with tempfile.TemporaryDirectory() as temp:
   lib=ModelLibrary(temp,dsn='')
   with self.assertRaisesRegex(ValueError,'not configured'):lib.list()
   self.assertFalse(lib.root.exists())
 def test_size_guard_runs_before_database(self):
  lib=ModelLibrary('/tmp',dsn='')
  with self.assertRaisesRegex(ValueError,'200 MB'):lib.upload(str(uuid.uuid4()),'part.stl',io.BytesIO(b'x'),201*1024*1024)
 def test_printer_files_can_be_3mf_projects_or_sliced(self):
  def archive(*names):
   out=io.BytesIO()
   with zipfile.ZipFile(out,'w') as z:
    for name in names:z.writestr(name,'x')
   return out.getvalue()
  class DB:
   def execute(self,sql,args=()):self.args=args;self.row={'archived':False} if 'archived FROM' in sql else {'id':args[0],'kind':args[3],'printer_profile':args[6]} if sql.startswith('INSERT') else {'id':args[0]};return self
   def fetchone(self):return self.row
  with tempfile.TemporaryDirectory() as temp:
   lib=ModelLibrary(temp,dsn='');lib.db=lambda:contextlib.nullcontext(DB())
   def upload(name,data,profile):return lib.upload(str(uuid.uuid4()),name,io.BytesIO(data),len(data),profile)
   project=archive('3D/3dmodel.model')
   self.assertEqual([upload('a.3mf',project,p)['kind'] for p in ('','snapmaker-u1','qidi-q2')],['model']*3)
   self.assertEqual(upload('a.gcode.3mf',archive('Metadata/plate_1.gcode'),'qidi-q2')['kind'],'sliced')
   with self.assertRaisesRegex(ValueError,'3MF or a sliced'):upload('a.stl',b'solid','qidi-q2')

if __name__=='__main__':unittest.main()
