// @vitest-environment jsdom
import { act,createElement } from 'react';
import { createRoot,type Root } from 'react-dom/client';
import { beforeEach,afterEach,expect,it,vi } from 'vitest';
vi.mock('next/script',()=>({default:()=>null}));
import AuthChallenge from '../../components/auth/AuthChallenge';
(globalThis as unknown as {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
let root:Root,container:HTMLDivElement;
const token=vi.fn(),render=vi.fn(),reset=vi.fn(),remove=vi.fn();
beforeEach(()=>{vi.resetAllMocks();process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY='local-public-site-key';render.mockReturnValue('local-widget');Object.assign(window,{turnstile:{render,reset,remove}});container=document.createElement('div');document.body.appendChild(container);root=createRoot(container);});
afterEach(()=>{act(()=>root.unmount());container.remove();delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;});
it('passes fresh callback token and clears on expiry/error',()=>{
 act(()=>root.render(createElement(AuthChallenge,{onToken:token,generation:0})));
 const options=render.mock.calls[0][1];expect(options.sitekey).toBe('local-public-site-key');
 act(()=>options.callback('local-token'));expect(token).toHaveBeenLastCalledWith('local-token');
 act(()=>options['expired-callback']());expect(token).toHaveBeenLastCalledWith('');
 act(()=>options['error-callback']());expect(token).toHaveBeenLastCalledWith('');
});
it('resets only its own widget on generation change, removes on unmount',()=>{
 act(()=>root.render(createElement(AuthChallenge,{onToken:token,generation:0})));
 expect(reset).not.toHaveBeenCalled();
 act(()=>root.render(createElement(AuthChallenge,{onToken:token,generation:1})));
 expect(render).toHaveBeenCalledTimes(1);expect(reset).toHaveBeenLastCalledWith('local-widget');
 act(()=>root.render(createElement('div')));expect(remove).toHaveBeenCalledExactlyOnceWith('local-widget');
});
it('fails closed without configured site key',()=>{
 delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
 act(()=>root.render(createElement(AuthChallenge,{onToken:token,generation:0})));
 expect(render).not.toHaveBeenCalled();expect(container.querySelector('[role=alert]')).not.toBeNull();
});
it('shows sanitized provider error and explicit retry without granting a token',()=>{
 act(()=>root.render(createElement(AuthChallenge,{onToken:token,generation:0})));
 const options=render.mock.calls[0][1];
 act(()=>options['error-callback']('300030'));
 expect(container.textContent).toContain('300030');expect(container.textContent).toContain('تعذر إكمال');
 const before=reset.mock.calls.length;
 act(()=>container.querySelector('button')!.dispatchEvent(new MouseEvent('click',{bubbles:true})));
 expect(reset).toHaveBeenCalledTimes(before+1);expect(reset).toHaveBeenLastCalledWith('local-widget');expect(token).toHaveBeenLastCalledWith('');
 expect(container.querySelector('[role=alert]')).toBeNull();
});
it('does not display arbitrary provider strings as error codes',()=>{
 act(()=>root.render(createElement(AuthChallenge,{onToken:token,generation:0})));
 act(()=>render.mock.calls[0][1]['error-callback']('untrusted-provider-string'));
 expect(container.textContent).not.toContain('untrusted-provider-string');
});
it('explains timeout and unsupported browser, fresh success clears errors',()=>{
 act(()=>root.render(createElement(AuthChallenge,{onToken:token,generation:0})));
 const options=render.mock.calls[0][1];act(()=>options['timeout-callback']());expect(container.textContent).toContain('مهلة');
 act(()=>options['unsupported-callback']());expect(container.textContent).toContain('لا يدعم');
 act(()=>options.callback('fresh-fixture-token'));expect(container.querySelector('[role=alert]')).toBeNull();expect(token).toHaveBeenLastCalledWith('fresh-fixture-token');
});
it('render errors fail closed with explanation',()=>{
 render.mockImplementation(()=>{throw Error('private failure');});
 act(()=>root.render(createElement(AuthChallenge,{onToken:token,generation:0})));
 expect(container.textContent).toContain('تعذر تحميل');expect(container.textContent).not.toContain('private failure');expect(token).toHaveBeenLastCalledWith('');
});
