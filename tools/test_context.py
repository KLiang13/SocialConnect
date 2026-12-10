#!/usr/bin/env python3
"""Static coverage and reference-closure tests. These do not test HTTP or application features."""
import unittest,re
from collections import Counter
import context as c

class ContextTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.slices=c.load('tools/slices.json');cls.routes=c.table('routes.tsv');cls.api=c.load('contracts/openapi.json')
    def test_exact_partition(self):
        have=Counter(c.route_key(r) for s in self.slices for r in c.selected(s,self.routes))
        self.assertEqual(have,Counter(c.route_key(r) for r in self.routes))
        seen=set();ids=[s['id'] for s in self.slices]
        self.assertEqual(len(ids),len(set(ids)))
        for s in self.slices:
            self.assertTrue(set(s['after'])<=seen);seen.add(s['id'])
    def test_table_names(self):
        tables=set(re.findall(r'^CREATE TABLE (\w+)',c.text('contracts/schema.sql'),re.M))
        for s in self.slices:
            self.assertTrue(set(s['tables'])<=tables,s['id'])
            for n in s['tables']:self.assertIn('CREATE TABLE '+n+' (',c.schema_view({n}))
    def test_coverage_ids(self):
        for k,p,expected in [('ac','AC',34),('ui','UI',44),('risk','R',28)]:
            valid={f'{p}{i:02}' for i in range(1,expected+1)}
            union=set()
            for s in self.slices:
                got=c.expand_ids(p,s[k]);self.assertTrue(got<=valid);union|=got
            self.assertEqual(union,valid)
    def test_contract_ref_closure(self):
        def walk(obj,root):
            if isinstance(obj,dict):
                if '$ref' in obj:
                    x=root
                    for p in obj['$ref'][2:].split('/'):x=x[p]
                if 'security' in obj:
                    for s in obj['security']:
                        for n in s:self.assertIn(n,root['components']['securitySchemes'])
                for v in obj.values():walk(v,root)
            elif isinstance(obj,list):
                for v in obj:walk(v,root)
        for path,ops in self.api['paths'].items():
            for verb,op in ops.items():
                result=c.contract([(verb.upper(),path)],self.api)
                self.assertEqual(result['paths'],{path:{verb:op}})
                walk(result,result)
        for s in self.slices:
            subset=[(r['method'],r['path']) for r in c.selected(s,self.routes)]
            doc=c.contract(subset,self.api);walk(doc,doc)
    def test_normative_guard(self):
        excerpt=c.sections('docs/02-BUSINESS-RULES.md',['## BR12','## Permission matrix'])
        self.assertIn('BR12',excerpt);self.assertIn('Permission matrix',excerpt)
if __name__=='__main__':unittest.main(verbosity=2)
