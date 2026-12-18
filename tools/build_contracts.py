#!/usr/bin/env python3
"""Deterministically build machine-readable contract and route acceptance map from the route manifest + explicit schema dictionary. No network."""
import csv, json, re
from pathlib import Path
R=Path(__file__).resolve().parents[1]; C=R/'contracts'
S={}
def ref(n): return {'$ref':f'#/components/schemas/{n}'}
def nullable(s): return {'anyOf':[s,{'type':'null'}]}
def text(n=None,m=None,**kw):
    s={'type':'string',**kw}
    if n is not None:s['minLength']=n
    if m is not None:s['maxLength']=m
    return s
def enum(*v): return {'type':'string','enum':list(v)}
def integer(minimum=0,maximum=None):
    s={'type':'integer','minimum':minimum}
    if maximum is not None:s['maximum']=maximum
    return s
def arr(x,maxItems=None,minItems=None,unique=False):
    s={'type':'array','items':x}
    if maxItems is not None:s['maxItems']=maxItems
    if minItems is not None:s['minItems']=minItems
    if unique:s['uniqueItems']=True
    return s
def obj(props,optional=()): return {'type':'object','additionalProperties':False,'properties':props,'required':[k for k in props if k not in optional]}
def add(n,props,optional=()):S[n]=obj(props,optional)
def save(p,data):p.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
ID=text(format='uuid'); TS=text(format='date-time'); BOOL={'type':'boolean'}; SEQ=text(pattern=r'^(0|[1-9][0-9]{0,18})$'); AUD=enum('public','friends','only_me'); KIND=enum('like','love','care','haha','wow','sad','angry'); ROLE=enum('admin','moderator','member'); PURPOSE=enum('avatar','cover','post','story','message'); MIME=enum('image/jpeg','image/png','image/webp','video/mp4','video/webm'); TARGET=enum('user','post','comment','story','group','page','message'); REASON=enum('spam','harassment','hate','violence','other'); RSTATUS=enum('open','resolved','dismissed'); ACTION=enum('dismiss','resolve','hide','suspend','restore'); USERNAME=text(3,30,pattern=r'^[a-z0-9_]{3,30}$'); SLUG=text(3,50,pattern=r'^[a-z0-9_-]{3,50}$'); NAME=text(3,100); BODY=text(0,5000); COUNT=integer(); VER=integer(1); URL=text(1,500,pattern=r'^/api/v1/'); CURSOR=text(1,2048)
# DTO schemas. Optional means omitted; nullable means explicit JSON null. All unknown fields rejected.
add('Relationship',{'state':enum('self','none','outgoing','incoming','friend'),'following':BOOL})
user={'id':ID,'username':USERNAME,'displayName':text(1,80),'avatarMediaId':nullable(ID),'relationship':ref('Relationship')}
add('UserSummary',user,['relationship'])
# Separate minimal block-list DTO avoids leaking media/profile.
add('BlockedUser',{'id':ID,'username':USERNAME,'displayName':text(1,80)})
profile={**user,'bio':text(0,500),'city':text(0,100),'coverMediaId':nullable(ID),'createdAt':TS,'friendCount':COUNT,'followerCount':COUNT,'followingCount':COUNT}
add('Profile',profile,['relationship','friendCount','followerCount','followingCount'])
add('Self',{**profile,'email':text(1,254,format='email'),'role':enum('user','admin'),'status':enum('active','suspended')},['relationship','friendCount','followerCount','followingCount'])
add('Session',{'id':ID,'deviceLabel':text(0,200),'createdAt':TS,'lastSeenAt':TS,'expiresAt':TS,'isCurrent':BOOL})
add('Media',{'id':ID,'purpose':PURPOSE,'mimeType':MIME,'bytes':integer(1,52428800),'width':nullable(integer(1)),'height':nullable(integer(1)),'url':URL})
add('PageSummary',{'id':ID,'slug':SLUG,'name':NAME})
add('GroupSummary',{'id':ID,'slug':SLUG,'name':NAME,'visibility':enum('public','private'),'membershipState':nullable(enum('pending','active','banned')),'myRole':nullable(ROLE)})
add('GroupPermissions',{'canJoin':BOOL,'canLeave':BOOL,'canPost':BOOL,'canManageMembers':BOOL,'canManageRoles':BOOL,'canModerate':BOOL,'canEdit':BOOL,'canArchive':BOOL,'canReport':BOOL})
add('PagePermissions',{'canFollow':BOOL,'canPublish':BOOL,'canManageMembers':BOOL,'canEdit':BOOL,'canArchive':BOOL,'canReport':BOOL})
add('Group',{**S['GroupSummary']['properties'],'description':text(0,2000),'createdAt':TS,'memberCount':COUNT,'permissions':ref('GroupPermissions')},['memberCount'])
add('Page',{**S['PageSummary']['properties'],'description':text(0,2000),'createdAt':TS,'followerCount':COUNT,'following':BOOL,'myRole':nullable(enum('admin','editor')),'permissions':ref('PagePermissions')},['followerCount'])
S['Actor']={'oneOf':[obj({'kind':{'const':'user'},'user':ref('UserSummary')}),obj({'kind':{'const':'page'},'page':ref('PageSummary')})]}
add('PostPreview',{'id':ID,'actor':ref('Actor'),'bodyExcerpt':text(0,500),'media':arr(ref('Media'),9),'createdAt':TS})
add('PostPermissions',{x:BOOL for x in ['canEdit','canDelete','canReact','canComment','canShare','canSave','canReport','canModerate']})
add('CommentPermissions',{x:BOOL for x in ['canEdit','canDelete','canReact','canReply','canReport','canModerate']})
S['ReactionCounts']=obj({k:COUNT for k in KIND['enum']})
add('Post',{'id':ID,'actor':ref('Actor'),'group':nullable(ref('GroupSummary')),'body':BODY,'audience':enum('public','friends','only_me','group'),'media':arr(ref('Media'),9),'original':nullable(ref('PostPreview')),'version':VER,'createdAt':TS,'updatedAt':TS,'reactionCounts':ref('ReactionCounts'),'myReaction':nullable(KIND),'commentCount':COUNT,'shareCount':COUNT,'saved':BOOL,'groupHidden':BOOL,'permissions':ref('PostPermissions')})
add('Comment',{'id':ID,'postId':ID,'author':nullable(ref('UserSummary')),'parentCommentId':nullable(ID),'body':nullable(text(1,2000)),'deleted':BOOL,'version':VER,'createdAt':TS,'updatedAt':TS,'reactionCounts':ref('ReactionCounts'),'myReaction':nullable(KIND),'replyCount':COUNT,'groupHidden':BOOL,'permissions':ref('CommentPermissions')})
add('FriendRequest',{'peer':ref('UserSummary'),'direction':enum('incoming','outgoing'),'requestedAt':TS})
add('Story',{'id':ID,'author':ref('UserSummary'),'body':text(0,500),'media':nullable(ref('Media')),'audience':AUD,'createdAt':TS,'expiresAt':TS,'viewed':BOOL,'viewCount':COUNT},['viewCount'])
add('StoryTray',{'owner':ref('UserSummary'),'stories':arr(ref('Story')),'allViewed':BOOL})
add('MessagePreview',{'id':ID,'seq':SEQ,'sender':ref('UserSummary'),'bodyExcerpt':text(0,500),'hasMedia':BOOL,'createdAt':TS})
add('ChatMemberSummary',{'user':ref('UserSummary'),'role':enum('admin','member'),'permissions':obj({'canRemove':BOOL,'canChangeRole':BOOL})})
add('Conversation',{'id':ID,'kind':enum('direct','group'),'title':nullable(text(1,100)),'members':arr(ref('ChatMemberSummary'),20),'myRole':enum('admin','member'),'unreadCount':COUNT,'lastMessage':nullable(ref('MessagePreview')),'canSend':BOOL,'canAddMembers':BOOL,'canLeave':BOOL,'lastReadSeq':SEQ,'updatedAt':TS})
add('Message',{'id':ID,'conversationId':ID,'seq':SEQ,'sender':ref('UserSummary'),'body':text(0,4000),'media':nullable(ref('Media')),'replyTo':nullable(ref('MessagePreview')),'createdAt':TS,'clientMessageId':ID})
add('Receipt',{'userId':ID,'seq':SEQ})
add('Notification',{'id':ID,'kind':enum('friend_request','friend_accept','post_reaction','post_comment','comment_reply','post_share','group_request','group_approve'),'actor':ref('UserSummary'),'postId':nullable(ID),'commentId':nullable(ID),'groupId':nullable(ID),'createdAt':TS,'readAt':nullable(TS),'link':text(1,500,pattern=r'^/(?!/)')})
report={'id':ID,'targetKind':TARGET,'targetId':ID,'reason':REASON,'details':text(0,1000),'status':RSTATUS,'createdAt':TS,'closedAt':nullable(TS)}
add('Report',report)
# Snapshot schema deliberately limited, never whole thread or private identity details.
add('TargetSnapshot',{'kind':TARGET,'id':ID,'displayName':text(1,80),'username':USERNAME,'bio':text(0,500),'name':NAME,'description':text(0,2000),'body':BODY,'createdAt':TS,'version':VER,'actor':obj({'kind':enum('user','page'),'id':ID,'displayName':text(1,100)})},['displayName','username','bio','name','description','body','createdAt','version','actor'])
add('ModerationAction',{'id':ID,'reportId':ID,'adminId':ID,'action':ACTION,'reason':text(1,1000),'createdAt':TS,'actionSeq':SEQ})
add('AdminReport',{**report,'reporter':obj({'id':ID,'username':USERNAME,'displayName':text(1,80)}),'targetSnapshot':nullable(ref('TargetSnapshot')),'targetState':enum('visible','hidden','deleted','archived','active','suspended'),'evidenceMedia':arr(ref('Media'),9),'allowedActions':arr(ACTION,5,unique=True),'audit':arr(ref('ModerationAction'))})
add('Member',{'user':ref('UserSummary'),'role':enum('admin','moderator','member','editor'),'state':nullable(enum('pending','active','banned')),'joinedAt':nullable(TS),'permissions':obj({'canRemove':BOOL,'canChangeRole':BOOL,'canApprove':BOOL,'canBan':BOOL,'canUnban':BOOL})})
add('Count',{'count':COUNT}); add('CsrfToken',{'token':text(1,4096)})
S['SearchResult']={'oneOf':[obj({'kind':{'const':k},'item':ref(t)}) for k,t in [('user','UserSummary'),('post','Post'),('group','GroupSummary'),('page','PageSummary')]]}
add('ErrorDetail',{'code':enum('INVALID_REQUEST','INVALID_CURSOR','AUTH_REQUIRED','INVALID_CREDENTIALS','FORBIDDEN','CSRF_INVALID','RESOURCE_NOT_FOUND','CONFLICT','INCOMING_REQUEST_EXISTS','VERSION_CONFLICT','IDEMPOTENCY_CONFLICT','CURSOR_EXPIRED','FILE_TOO_LARGE','UNSUPPORTED_MEDIA','RANGE_NOT_SATISFIABLE','VALIDATION_ERROR','RATE_LIMITED','INTERNAL_ERROR','DEPENDENCY_UNAVAILABLE'),'message':text(1,500),'requestId':ID,'fields':{'type':'object','additionalProperties':text(0,500)},'currentVersion':VER},['fields','currentVersion'])
add('Error',{'error':ref('ErrorDetail')}); add('PageInfo',{'nextCursor':nullable(CURSOR),'hasMore':BOOL}); add('Health',{'status':enum('ok','unavailable'),'components':{'type':'object','additionalProperties':enum('ok','unavailable','degraded')}},['components'])
# Request bodies, all fields strict.
add('Signup',{'email':text(3,254,format='email'),'username':USERNAME,'displayName':text(1,80),'password':text(12,128)})
add('Login',{'email':text(3,254,format='email'),'password':text(1,128)})
add('PasswordChange',{'oldPassword':text(1,128),'newPassword':text(12,128)})
add('ProfilePatch',{'displayName':text(1,80),'bio':text(0,500),'city':text(0,100),'avatarMediaId':nullable(ID),'coverMediaId':nullable(ID)},['displayName','bio','city','avatarMediaId','coverMediaId']);S['ProfilePatch']['minProperties']=1
add('Upload',{'file':{'type':'string','format':'binary'},'purpose':PURPOSE})
add('PostCreate',{'body':BODY,'audience':enum('public','friends','only_me','group'),'mediaIds':arr(ID,9,unique=True),'groupId':nullable(ID),'pageId':nullable(ID),'originalPostId':nullable(ID)},['body','mediaIds','groupId','pageId','originalPostId'])
add('PostPatch',{'version':VER,'body':BODY,'audience':AUD},['body','audience']);S['PostPatch']['minProperties']=2
add('CommentCreate',{'body':text(1,2000),'parentCommentId':nullable(ID)},['parentCommentId']);add('CommentPatch',{'version':VER,'body':text(1,2000)});add('ReactionSet',{'kind':KIND})
add('StoryCreate',{'body':text(0,500),'mediaId':nullable(ID),'audience':AUD},['body','mediaId']);add('DirectCreate',{'peerId':ID})
add('GroupChatCreate',{'title':text(1,100),'memberIds':arr(ID,19,2,True)})
add('MessageCreate',{'clientMessageId':ID,'body':text(0,4000),'mediaId':nullable(ID),'replyToSeq':nullable(SEQ)},['body','mediaId','replyToSeq']);add('ReadCursor',{'seq':SEQ});add('ChatMember',{'userId':ID});add('ChatRole',{'role':enum('admin','member')})
add('GroupCreate',{'slug':SLUG,'name':NAME,'description':text(0,2000),'visibility':enum('public','private')},['description']);add('GroupPatch',{'name':NAME,'description':text(0,2000)},['name','description']);S['GroupPatch']['minProperties']=1;add('GroupRole',{'role':ROLE})
add('PageCreate',{'slug':SLUG,'name':NAME,'description':text(0,2000)},['description']);add('PagePatch',{'name':NAME,'description':text(0,2000)},['name','description']);S['PagePatch']['minProperties']=1
add('PageMember',{'userId':ID,'role':enum('admin','editor')});add('PageRole',{'role':enum('admin','editor')});add('ReportCreate',{'targetKind':TARGET,'targetId':ID,'reason':REASON,'details':text(0,1000)},['details']);add('ReportResolve',{'action':enum('dismiss','resolve','hide','suspend'),'reason':text(1,1000)});add('Restore',{'reason':text(1,1000)})
# Additional cross-field semantics remain service/SQL constraints; docs/02 and 11 normative.
rows=list(csv.DictReader((C/'routes.tsv').open(),delimiter='\t'))
ledger={'/posts','/posts/:id/comments','/stories','/groups','/pages','/conversations/group','/reports','/conversations/:id/members','/pages/:id/members'}
create={'/auth/signup','/media','/posts','/posts/:id/comments','/conversations/direct','/conversations/group','/conversations/:id/messages','/stories','/groups','/pages','/reports','/friends/requests/:peerId'}
query={
 'username':USERNAME,'direction':{**enum('incoming','outgoing'),'default':'incoming'},'mode':{**enum('ranked','latest'),'default':'ranked'},'q':text(2,80),'type':{**enum('user','post','group','page'),'default':'user'},'afterSeq':SEQ,'mine':{**BOOL,'default':False},'state':{**enum('active','pending','banned'),'default':'active'},'status':{**RSTATUS,'default':'open'},'unread':{**BOOL,'default':False},'moderation':{**BOOL,'default':False},'cursor':CURSOR}
acmap={'F01':['AC01','AC02'],'F02':['AC03','AC28'],'F03':['AC04','AC05','AC26'],'F04':['AC06','AC07','AC26'],'F05':['AC08','AC09','AC26'],'F06':['AC10','AC11'],'F07':['AC12','AC15','AC30'],'F08':['AC13','AC14','AC15','AC31'],'F09':['AC16','AC28'],'F10':['AC17','AC18','AC26'],'F11':['AC19','AC26'],'F12':['AC20','AC29']}
def resp(description,schema=None,headers=None,ctype='application/json'):
 d={'description':description}
 if schema is not None:d['content']={ctype:{'schema':schema}}
 if headers:d['headers']=headers
 return d
def header(s,required=False):return {'schema':s,'required':required}
def envelope(s):return obj({'data':s})
def paged(s):return obj({'data':arr(s),'page':ref('PageInfo')})
paths={}; coverage=[]
for r in rows:
 method,path,req,typ=r['method'],r['path'],r['request'],r['response']; opid=method.lower()+'_'+re.sub(r'[^a-zA-Z0-9]+','_',path).strip('_'); p='/api/v1'+re.sub(r':(\w+)',r'{\1}',path)
 useledger=method=='POST' and path in ledger; public=path in ('/auth/csrf','/auth/signup','/auth/login'); logout=path=='/auth/logout'
 params=[{'name':name,'in':'path','required':True,'schema':ID} for name in re.findall(r':(\w+)',path)]
 if method!='GET':
  params+=[{'name':'Origin','in':'header','required':True,'schema':text(1,500),'description':'Must equal PUBLIC_ORIGIN.'},{'name':'X-CSRF-Token','in':'header','required':True,'schema':text(1,4096)}]
 if useledger:params.append({'name':'Idempotency-Key','in':'header','required':True,'schema':ID})
 if method=='GET' and req!='-':
  for q in req.split(','):
   if q=='Range?': params.append({'name':'Range','in':'header','required':False,'schema':text(1,100)});continue
   assert q in query,(path,q)
   params.append({'name':q,'in':'query','required':q in ('username','q'),'schema':query[q]})
  if 'cursor' in req.split(',') or 'afterSeq' in req.split(','):params.append({'name':'limit','in':'query','required':False,'schema':{'type':'integer','minimum':1,'maximum':100 if path.endswith('/messages') else 50,'default':30 if path.endswith('/messages') else 20}})
 op={'operationId':opid,'summary':r['rule'],'tags':[r['feature']],'x-phase':r['phase'],'x-ledger':useledger,'security':([] if public or logout else [{'sessionCookie':[]}]),'parameters':params,'responses':{}}
 if method in ('POST','PUT','PATCH') and req!='-':
  assert req in S,(path,req);op['requestBody']={'required':True,'content':{'multipart/form-data' if req=='Upload' else 'application/json':{'schema':ref(req)}}}
 if typ=='204':op['responses']['204']=resp('No content')
 elif typ=='binary':
  headers={'Accept-Ranges':header({'const':'bytes'}, required=True),'Cache-Control':header({'const':'private, no-store'}, required=True)}
  for code in ('200','206'):
   range_headers={'Content-Range':header(text(), required=True)} if code=='206' else {}
   op['responses'][code]={'description':'Authorized media bytes','headers':{**headers,**range_headers},'content':{k:{'schema':{'type':'string','format':'binary'}} for k in MIME['enum']}}
  op['responses']['416']=resp('Invalid range, only after authorization',ref('Error'),{'Content-Range':header(text(), required=True)})
 else:
  islist=typ.endswith('[]'); t=typ[:-2] if islist else typ
  if path=='/blocks':t='BlockedUser'
  assert t in S,(path,t)
  schema=paged(ref(t)) if islist and ('cursor' in req or 'afterSeq' in req) else envelope(arr(ref(t)) if islist else ref(t))
  codes=['201'] if method=='POST' and path in create else ['200']
  if useledger or path in ('/conversations/direct','/conversations/:id/messages','/friends/requests/:peerId'):codes=sorted(set(codes+['200']))
  for code in codes:op['responses'][code]=resp('Successful authorized response',schema)
 for code in ('400','401','403','404','409','410','413','415','422','429','500','503'):
  op['responses'][code]={'$ref':'#/components/responses/'+('RateLimited' if code=='429' else 'Error')}
 paths.setdefault(p,{})[method.lower()]=op
 ac=sorted(set(acmap[r['feature']]+['AC21','AC32']+(['AC25'] if useledger else [])+(['AC28'] if typ=='binary' or path=='/media' else [])))
 coverage.append({'method':method,'path':path,'phase':r['phase'],'feature':r['feature'],'acceptance':','.join(ac),'retry':'ledger' if useledger else ('message-key' if method=='POST' and path=='/conversations/:id/messages' else ('read' if method=='GET' else 'per-business-rule')),'requiredChecks':'success;schema;authz;input;db-side-effects' if method!='GET' else 'success;schema;authz;input;no-leak'})
for path in ('/healthz','/readyz'):
 responses={'200':resp('Healthy',ref('Health'))}
 if path=='/readyz':responses['503']=resp('Unavailable',ref('Health'))
 paths[path]={'get':{'operationId':path[1:],'summary':'Health check without credentials','security':[],'responses':responses}}
openapi={'openapi':'3.1.0','info':{'title':'SocialConnect API','version':'3.0.0','description':'Normative machine-readable baseline. Business rules, cross-field constraints and exact visibility semantics in docs/02 and docs/11. Do not infer authorization from JSON schema.'},'servers':[{'url':'/'}],'paths':paths,'components':{'securitySchemes':{'sessionCookie':{'type':'apiKey','in':'cookie','name':'sc_session'}},'schemas':S,'responses':{'Error':resp('Error',ref('Error')),'RateLimited':resp('Error',ref('Error'),{'Retry-After':header(text(), required=True)})}}}
save(C/'openapi.json',openapi)
with (C/'route-coverage.tsv').open('w') as f:
 w=csv.DictWriter(f,fieldnames=list(coverage[0]),delimiter='\t',lineterminator='\n');w.writeheader();w.writerows(coverage)
# WebSocket schema uses standalone JSON Schema; field names and payloads restricted.
def event(kind,data):return obj({'type':{'const':kind},'eventId':ID,'at':TS,'data':data})
def command(kind,data):return obj({'type':{'const':kind},'data':data})
server=[event('ready',obj({})),event('access.changed',obj({})),event('session.revoked',obj({})),event('notification.changed',obj({'notificationId':ID},['notificationId'])),event('conversation.changed',obj({'conversationId':ID})),event('message.created',obj({'conversationId':ID,'seq':SEQ})),event('message.hidden',obj({'conversationId':ID,'seq':SEQ})),event('receipt.changed',obj({'conversationId':ID})),event('typing.changed',obj({'conversationId':ID,'userId':ID,'typing':BOOL})),event('presence.changed',obj({'userId':ID,'online':BOOL}))]
client=[command('typing.set',obj({'conversationId':ID,'typing':BOOL})),command('presence.subscribe',obj({'userIds':arr(ID,100,unique=True)}))]
save(C/'ws-events.json',{'$schema':'https://json-schema.org/draft/2020-12/schema','title':'SocialConnect WebSocket envelope','type':'object','$defs':{'serverEvent':{'oneOf':server},'clientCommand':{'oneOf':client}},'oneOf':[{'$ref':'#/$defs/serverEvent'},{'$ref':'#/$defs/clientCommand'}]})
print(f'Generated {len(rows)} REST routes + 2 health, {len(S)} DTO schemas, {len(server)} server WS events, {len(client)} client commands')
