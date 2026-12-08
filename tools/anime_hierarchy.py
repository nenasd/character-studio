"""Original owner/renderer metadata, independent of names, game or costumes."""
HIERARCHY_CLASSES={1,4,23,33,95,137} # GameObject, Transform, renderers, filter, Animator

def object_identity(obj):
    f=obj.assetsFile
    return str(f.originalPath),str(f.offset),str(f.fileName),str(obj.m_PathID)

def animator_hierarchies(manager):
    rows={}
    for file in manager.assetsFileList:
        for actor in file.Objects:
            if str(actor.GetType().Name)!='Animator':continue
            found,root=actor.m_GameObject.TryGet()
            components=[];unresolved=[];seen=set()
            pending=[(root,str(root.Name))] if found else []
            if not found:unresolved.append({'kind':'animator-owner','pathId':str(actor.m_GameObject.m_PathID)})
            while pending:
                go,path=pending.pop();key=object_identity(go)
                if key in seen:continue
                seen.add(key)
                for field in ['m_SkinnedMeshRenderer','m_MeshRenderer']:
                    renderer=getattr(go,field,None)
                    if renderer is None:continue
                    mesh=getattr(renderer,'m_Mesh',None)
                    if mesh is None:
                        mf=getattr(go,'m_MeshFilter',None);mesh=getattr(mf,'m_Mesh',None)
                    components.append({'id':':'.join(object_identity(renderer)[1:]),'name':str(go.Name),'path':path,
                        'type':str(renderer.GetType().Name),'meshId':str(mesh.m_PathID) if mesh is not None else None,
                        'referencePresent':mesh is not None and int(mesh.m_PathID)!=0,'resolved':None,
                        'meshBodyRead':False,'materialBodiesRead':False,'active':None,
                        'evidence':'original-gameobject-transform-renderer-links; geometry-and-material-bodies-not-requested'})
                transform=getattr(go,'m_Transform',None)
                if transform is None:continue
                for pointer in transform.m_Children:
                    ok,child=pointer.TryGet()
                    if not ok:
                        if int(pointer.m_PathID):unresolved.append({'kind':'child-transform','pathId':str(pointer.m_PathID)})
                        continue
                    ok,child_go=child.m_GameObject.TryGet()
                    if ok:pending.append((child_go,path+'/'+str(child_go.Name)))
                    elif int(child.m_GameObject.m_PathID):unresolved.append({'kind':'child-owner','pathId':str(child.m_GameObject.m_PathID)})
            rows[object_identity(actor)]={'components':components,'hasSkin':any(c['type']=='SkinnedMeshRenderer' for c in components) if found and not unresolved else None,
                'hierarchyMetadata':{'ownerResolved':bool(found),'objects':len(seen),'unresolved':unresolved,'scope':'ownership-and-renderer-links-only','assemblyVerified':False}}
    return rows
