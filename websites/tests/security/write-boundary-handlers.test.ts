import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { prototypeWriteHandlers, type WriteBoundaryDependencies } from '../../prototypes/write-boundary/handlers';


const owner = '11111111-1111-4111-8111-111111111111';
const category = '33333333-3333-4333-8333-333333333333';
// هوية كاتب تجريبية للاختبارات فقط حتى تمر البوابات مع وضع التحقق المفعّل في CI
process.env.DIRECTORY_VERIFICATION_WRITER_ID = '11111111-1111-4111-8111-111111111111';

const query = vi.fn(async (sql: string, params?: unknown[]) => {
  void sql; void params;
  return { rows: [{ id: 'local', status: 'pending' }] };
});
const connect = vi.fn(async () => ({query,release:vi.fn()}));
const deps: WriteBoundaryDependencies = {
  pool:{connect},getUser:vi.fn(async () => ({id:owner})),checkLimit:vi.fn(() => null),verifyBusinessToken:vi.fn(async () => true),
  newRecordId:()=>category,recordOutcome:vi.fn(),
};
const handler = prototypeWriteHandlers(deps);
const request = (body: unknown) => new NextRequest('http://localhost/prototype', {method:'POST',body:JSON.stringify(body)});
const company = {name:'Local',categoryId:category,turnstileToken:'test-only'};
beforeEach(() => {
  vi.clearAllMocks();
  query.mockImplementation(async () => ({ rows: [{ id: 'local', status: 'pending' }] }));
  vi.mocked(deps.getUser).mockResolvedValue({id:owner});
  vi.mocked(deps.checkLimit).mockReturnValue(null);
  vi.mocked(deps.verifyBusinessToken).mockResolvedValue(true);
});
describe('Proof-only handler gates, mocked dependencies, no network', () => {
  it('rejects a visitor without obtaining a writer connection', async () => {
    vi.mocked(deps.getUser).mockResolvedValue(null);
    expect((await handler.business(request(company))).status).toBe(401);
    expect(connect).not.toHaveBeenCalled();
  });
  it('rejects failed or expired token before obtaining a writer connection', async () => {
    vi.mocked(deps.verifyBusinessToken).mockResolvedValue(false);
    expect((await handler.business(request(company))).status).toBe(400);
    expect(connect).not.toHaveBeenCalled();
  });
  it('rejects at rate limit before auth or database work', async () => {
    vi.mocked(deps.checkLimit).mockReturnValue(NextResponse.json({}, {status:429}));
    expect((await handler.business(request(company))).status).toBe(429);
    expect(deps.getUser).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });
  it('rejects oversized body before writer connection and token check', async () => {
    expect((await handler.business(request({...company,name:'x'.repeat(17000)}))).status).toBe(413);
    expect(connect).not.toHaveBeenCalled();
    expect(deps.verifyBusinessToken).not.toHaveBeenCalled();
  });
  it('uses verified identity and constant pending state rather than body claims', async () => {
    expect((await handler.business(request({...company,owner_id:'forged',status:'approved'}))).status).toBe(201);
    const insert = query.mock.calls.find(call => String(call[0]).includes('INSERT'));
    expect(insert?.[0]).toContain("'pending'");
    expect(insert?.[1]).toEqual([category,owner,'Local',null,category,null,null]); // city/country اختيارية وتُمرَّر null عند غيابها
  });
  it('returns the existing data record shape, not the pg rows wrapper', async () => {
    const result = await handler.business(request(company));
    expect(await result.json()).toEqual({data:{id:'local',status:'pending'}});
  });
  it('maps review duplicate SQLSTATE to the existing 409 message', async () => {
    query.mockImplementation(async sql => {
      if (sql.includes('INSERT')) throw Object.assign(new Error('private detail'),{code:'23505'});
      return {rows:[]};
    });
    const result = await handler.review(request({rating:4}),category);
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({error:'لقد قيّمت هذه الشركة من قبل'});
  });
  it('hides internal database details with the existing business error', async () => {
    query.mockImplementation(async sql => {
      if (sql.includes('INSERT')) throw new Error('private database detail');
      return {rows:[]};
    });
    const result=await handler.business(request(company));
    expect(result.status).toBe(500);
    expect(await result.json()).toEqual({error:'تعذر حفظ الطلب'});
  });
  it('hides nonduplicate review failures with the existing generic message', async () => {
    query.mockImplementation(async sql => {
      if (sql.includes('INSERT')) throw Object.assign(new Error('private detail'),{code:'42501'});
      return {rows:[]};
    });
    const result=await handler.review(request({rating:4}),category);
    expect(result.status).toBe(500);
    expect(await result.json()).toEqual({error:'تعذر حفظ التقييم'});
  });
  it('retains Arabic token rejection and does not claim a genuine Cloudflare test', async () => {
    vi.mocked(deps.verifyBusinessToken).mockResolvedValue(false);
    expect(await (await handler.business(request(company))).json()).toEqual({error:'فشل التحقق الأمني (Turnstile)'});
  });
  it('does not report success for a missing INSERT RETURNING record', async () => {
    query.mockResolvedValue({rows:[]});
    expect((await handler.business(request(company))).status).toBe(500);
    expect(query.mock.calls.some(([sql]) => sql === 'ROLLBACK')).toBe(true);
    expect(query.mock.calls.some(([sql]) => sql === 'COMMIT')).toBe(false);
  });
  it('records an unknown commit with preallocated UUID and never inserts twice', async () => {
    query.mockImplementation(async sql => {
      if (sql === 'COMMIT') throw new Error('Lost commit reply');
      return {rows:[{id:'local',status:'pending'}]};
    });
    expect((await handler.business(request(company))).status).toBe(500);
    expect(query.mock.calls.filter(([sql])=>sql.includes('INSERT'))).toHaveLength(1);
    expect(deps.recordOutcome).toHaveBeenCalledWith({kind:'business',recordId:category,ownerId:owner,outcome:'unknown'});
  });
  it('records ordinary operation failure separately from unknown commit', async () => {
    query.mockImplementation(async sql => {
      if(sql.includes('INSERT'))throw new Error('Failure before commit');
      return {rows:[]};
    });
    await handler.business(request(company));
    expect(deps.recordOutcome).toHaveBeenCalledWith({kind:'business',recordId:category,ownerId:owner,outcome:'failed'});
  });
  it('review uses session identity and does not introduce a new review captcha requirement', async () => {
    expect((await handler.review(request({rating:4,user_id:'forged',status:'approved'}),category)).status).toBe(201);
    const insert = query.mock.calls.find(call => String(call[0]).includes('INSERT'));
    expect(insert?.[1]).toEqual([category,category,owner,4,null]);
    expect(deps.verifyBusinessToken).not.toHaveBeenCalled();
  });
});
