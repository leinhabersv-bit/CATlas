import {describe,it,expect} from 'vitest';
import {releaseNotice} from '../src/ui/components/UpdateNotice.js';

describe('CATlas release notice',()=>{
  it('notifies even when no service worker event was received',()=>{
    expect(releaseNotice('old-build','new-build','old-build')).toEqual({kind:'available',release:'new-build'});
  });
  it('confirms a newly loaded build on reopening',()=>{
    expect(releaseNotice('new-build','new-build','old-build')).toEqual({kind:'installed',release:'new-build'});
  });
  it('does not prompt after the installed build has been acknowledged',()=>{
    expect(releaseNotice('new-build','new-build','new-build')).toBeNull();
  });
  it('does not invent an available update when the network check fails',()=>{
    expect(releaseNotice('old-build',undefined,'old-build')).toBeNull();
  });
});
