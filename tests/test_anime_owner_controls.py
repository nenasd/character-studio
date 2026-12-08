import sys,unittest
from pathlib import Path
from types import SimpleNamespace as S
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'tools'))
from anime_owner_controls import owner_ancestors


def pointer(target,path_id):
    return S(m_PathID=path_id,TryGet=lambda:(target is not None,target))


def owner(path_id,parent=None):
    file=S(originalPath='source.blk',offset=10,fileName='cab')
    result=S(assetsFile=file,m_PathID=path_id)
    result.m_Transform=S(m_GameObject=pointer(result,path_id),
                         m_Father=pointer(parent.m_Transform if parent else None,parent.m_PathID if parent else 0))
    return result


class OwnerAncestorsTests(unittest.TestCase):
    def test_nested_prefab_keeps_ordered_original_parent_identities(self):
        root=owner(9007199254740993);parent=owner(2,root);actor=owner(3,parent)
        self.assertEqual(owner_ancestors(actor),[['source.blk','10','cab','2'],['source.blk','10','cab','9007199254740993']])
        self.assertEqual(owner_ancestors(root),[])

    def test_missing_parent_and_cycles_are_not_accepted(self):
        actor=owner(1);actor.m_Transform.m_Father=pointer(None,99)
        with self.assertRaisesRegex(ValueError,'PARENT_UNRESOLVED'):owner_ancestors(actor)
        actor.m_Transform.m_Father=pointer(actor.m_Transform,1)
        with self.assertRaisesRegex(ValueError,'PARENT_CYCLE'):owner_ancestors(actor)


if __name__=='__main__':unittest.main()
