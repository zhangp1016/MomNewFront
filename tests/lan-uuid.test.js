import assert from 'node:assert/strict';
import test from 'node:test';
import {newUuid} from '../src/factory/uuid.js';

test('factory uses native UUIDs on secure origins',()=>{
  assert.equal(newUuid({randomUUID:()=> 'native'}),'native');
});

test('LAN HTTP request IDs retain UUID v4 format and independent randomness',()=>{
  const source={getRandomValues:bytes=>crypto.getRandomValues(bytes)};
  const ids=new Set(Array.from({length:100},()=>newUuid(source)));
  assert.equal(ids.size,100);
  for(const id of ids)assert.match(id,/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  assert.equal(newUuid({getRandomValues:bytes=>bytes.fill(255)}),'ffffffff-ffff-4fff-bfff-ffffffffffff');
});
