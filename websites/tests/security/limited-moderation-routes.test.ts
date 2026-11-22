import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { resetRateLimitStore } from '../../lib/rate-limit';
const mocks=vi.hoisted(()=>({requireAdmin:vi.fn(),getStore:vi.fn(),legacy:vi.fn(),listBusinesses:vi.fn(),listReviews:vi.fn(),moderateBusiness:vi.fn(),moderateReview:vi.fn()}));
vi.mock('../../lib/auth/requireAdmin',()=>({requireAdmin:mocks.requireAdmin}));
vi.mock('../../lib/db/restricted-moderation',()=>({getRestrictedModerationStore:mocks.getStore}));
vi.mock('../../lib/supabase/server',()=>({createAdminSupabaseClient:mocks.legacy}));
import { GET as businesses } from '../../app/api/admin/queue/route';
import { GET as reviews } from '../../app/api/admin/reviews/route';
import { PATCH as businessDecision } from '../../app/api/admin/queue/[id]/route';
import { PATCH as reviewDecision } from '../../app/api/admin/reviews/[id]/route';
const actor='11111111-1111-4111-8111-111111111111';
const id='33333333-3333-4333-8333-333333333333';
const params={params:Promise.resolve({id})};
const request=()=>new NextRequest('https://example.test/api/admin/queue/'+id,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({decision:'approved',actor:'forged'})});
beforeEach(()=>{
 vi.resetAllMocks(); resetRateLimitStore();
 mocks.requireAdmin.mockResolvedValue({userId:actor});
 mocks.getStore.mockReturnValue(mocks);
 mocks.listBusinesses.mockResolvedValue([]); mocks.listReviews.mockResolvedValue([]);
 mocks.moderateBusiness.mockResolvedValue({id,status:'approved'}); mocks.moderateReview.mockResolvedValue({id,status:'approved'});
});
it.each([businesses,reviews])('restricted queue uses no service-role client',async handler=>{
 expect((await handler()).status).toBe(200); expect(mocks.legacy).not.toHaveBeenCalled();
});
it.each([businesses,reviews])('unauthorized queue does not construct store',async handler=>{
 mocks.requireAdmin.mockResolvedValue(null); expect((await handler()).status).toBe(403); expect(mocks.getStore).not.toHaveBeenCalled();
});
it.each([[businessDecision,'moderateBusiness'],[reviewDecision,'moderateReview']] as const)('restricted decision stamps the verified actor',async(handler,key)=>{
 expect((await handler(request(),params)).status).toBe(200);
 expect(mocks[key]).toHaveBeenCalledWith(actor,id,{decision:'approved'}); expect(mocks.legacy).not.toHaveBeenCalled();
});
it.each(['PT400','PT403','PT404','PT409'])('restricted error %s maps without legacy fallback',async code=>{
 mocks.moderateBusiness.mockRejectedValue({code});
 const statuses={PT400:400,PT403:403,PT404:404,PT409:409};
 expect((await businessDecision(request(),params)).status).toBe(statuses[code as keyof typeof statuses]);
 expect(mocks.legacy).not.toHaveBeenCalled();
});
it('unknown commit outcome returns failure without retry or legacy fallback',async()=>{
 mocks.moderateReview.mockRejectedValue(new Error('unknown commit'));
 expect((await reviewDecision(request(),params)).status).toBe(500);
 expect(mocks.moderateReview).toHaveBeenCalledTimes(1); expect(mocks.legacy).not.toHaveBeenCalled();
});
it('invalid restricted configuration cannot fall back',async()=>{
 mocks.getStore.mockImplementation(()=>{throw new Error('configuration');});
 expect((await businessDecision(request(),params)).status).toBe(500); expect(mocks.legacy).not.toHaveBeenCalled();
});
