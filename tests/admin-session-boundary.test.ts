import type {PrismaClient} from '@prisma/client';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {adminCacheIdentity,requireAdmin} from '../src/modules/admin/boundary';
import {signedSessionToken} from '../src/modules/auth/signed-session';
import {announceStaffSessionChange,watchStaffSession} from '../src/lib/staff-session-events';

vi.mock('../src/modules/auth/signed-session',()=>({signedSessionToken:vi.fn()}));
afterEach(()=>{vi.resetAllMocks();vi.unstubAllGlobals()});

describe('staff workspace session isolation',()=>{
  it('allows matching workspaces and rejects an earlier session of the same administrator',async()=>{
    vi.mocked(signedSessionToken).mockResolvedValue('verified-fixture');
    const future=new Date(Date.now()+60_000);
    const row={userId:'staff',id:'current',userRole:'admin',active:true,emailVerified:true,
      credentialAt:new Date(),authMethod:'email-password',sessionExpiresAt:future,grantExpiresAt:future,
      telegramLaunchId:null,telegramId:null};
    const db={$queryRaw:vi.fn().mockResolvedValue([row])} as unknown as PrismaClient;
    const headers=new Headers({'x-lowwin-admin-workspace':adminCacheIdentity('staff','current','OWNER')});
    await expect(requireAdmin(db,headers)).resolves.toMatchObject({sessionId:'current'});
    headers.set('x-lowwin-admin-workspace',adminCacheIdentity('staff','previous','OWNER'));
    await expect(requireAdmin(db,headers)).rejects.toMatchObject({status:403,code:'ADMIN_LOGIN_REQUIRED'});
    expect(db.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('requires authentication even with the expected workspace fingerprint',async()=>{
    vi.mocked(signedSessionToken).mockResolvedValue(null);
    const db={$queryRaw:vi.fn()} as unknown as PrismaClient;
    const headers=new Headers({'x-lowwin-admin-workspace':adminCacheIdentity('staff','current','OWNER')});
    await expect(requireAdmin(db,headers)).rejects.toMatchObject({status:401});
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('revalidates after a sibling session change or history restoration and detaches listeners',()=>{
    const setItem=vi.fn(),tab=Object.assign(new EventTarget(),{localStorage:{setItem}});
    vi.stubGlobal('window',tab);
    const changed=vi.fn(),unwatch=watchStaffSession(changed);
    announceStaffSessionChange();
    const [key,signal]=setItem.mock.calls[0];
    expect(signal).toMatch(/^[\da-f-]{36}$/);
    tab.dispatchEvent(Object.assign(new Event('storage'),{key:'unrelated'}));
    tab.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:false}));
    expect(changed).not.toHaveBeenCalled();
    tab.dispatchEvent(Object.assign(new Event('storage'),{key}));
    tab.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));
    expect(changed).toHaveBeenCalledTimes(2);
    unwatch();
    tab.dispatchEvent(Object.assign(new Event('storage'),{key}));
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
