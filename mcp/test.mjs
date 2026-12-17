import test from "node:test";
import { mcpAccess } from "../src/mcpAccess.ts";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { manager, linkDownloadArchive } from "./manager.mjs";

test("offline Overseer session", t=>{
  const root=fs.mkdtempSync(join(tmpdir(),"overseer-test-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const game=join(root,"Fallout 4");
  const put=(file,data)=>{
    fs.mkdirSync(join(file,".."),{recursive:true});
    fs.writeFileSync(file,data);
  };
  function plugin(path,master="") {
    const b=Buffer.alloc(master?31+master.length:24);
    b.write("TES4");
    b.writeUInt32LE(b.length-24,4);
    if(master){
      b.write("MAST",24);
      b.writeUInt16LE(master.length+1,28);
      b.write(master,30);
    }
    put(path,b);
  }
  const dataDir=join(root,"Data");
  put(join(root,"data/settings.json"),JSON.stringify({activeGame:"fallout4",setupDone:true,games:{fallout4:{dataDir,gameDir:root}}}));
  plugin(join(dataDir,"Fallout4.esm"));
  put(join(game,"data/active.txt"),"Test");
  const profile=join(game,"profiles/Test");
  put(join(profile,"modlist.txt"),"-Base\n");
  put(join(profile,"plugins.txt"),"*Fallout4.esm\n");
  plugin(join(game,"mods/Base/Base.esp"),"Fallout4.esm");
  put(join(game,"mods/Base/textures/test.dds"),"a");
  plugin(join(game,"downloads/Patch/Data/Patch.esp"),"Base.esp");
  put(join(game,"downloads/Patch/Data/textures/test.dds"),"b");
  put(join(game,"downloads/Patch-1234-1-0.zip"),"zip");

  const run=manager(root,true,true);
  assert.throws(()=>manager(root,false)("fix"),/Read-only/);
  assert.throws(()=>run("install",{name:"../bad"}));
  const blocked=run("install",{name:"Patch"});
  assert.equal(blocked.applied,false);
  assert.match(blocked.blockers.join(),/Base.esp/);
  assert.equal(fs.existsSync(join(game,"mods/Patch")),false);
  assert.equal(run("enable",{name:"Base"}).applied,true);
  assert.match(manager(root,true)("install",{name:"Patch"}).blockers.join(),/winner/);
  const installed=run("install",{name:"Patch"});
  assert.equal(installed.applied,true,JSON.stringify(installed.blockers));
  assert.equal(installed.conflictCount,1);
  const archiveMap=JSON.parse(fs.readFileSync(join(game,"data/installs.json"),"utf8"));
  assert.equal(archiveMap["Patch-1234-1-0.zip"],"Patch");
  const linkDl=join(root,"link-downloads"), linkData=join(root,"link-data");
  fs.mkdirSync(linkDl,{recursive:true});
  for(const name of [
    "SMIM SE 2-08-659-2-08.7z",
    "Faultier's PBR Landscapes 2k-125308-2-0-2-1751799808.7z",
    "Faultier's PBR Landscape JSON fix-125308-2-0-3-1-1769686062.7z",
    "Crash Logger SSE AE VR - PDB support.7z",
    "PGPatcher-1234-2-0.7z",
    "fcf3c32d-3729-4276-82aa-d3174643c470.7z",
  ]) put(join(linkDl,name),"zip");
  linkDownloadArchive(linkDl,linkData,["SMIM","Faultiers PBR Landscapes","Crash Logger"],["PGPatcher"]);
  const links=JSON.parse(fs.readFileSync(join(linkData,"installs.json"),"utf8"));
  assert.equal(links["SMIM SE 2-08-659-2-08.7z"],"SMIM");
  assert.equal(links["Faultier's PBR Landscapes 2k-125308-2-0-2-1751799808.7z"],"Faultiers PBR Landscapes");
  assert.equal(links["Faultier's PBR Landscape JSON fix-125308-2-0-3-1-1769686062.7z"],"Faultiers PBR Landscapes");
  assert.equal(links["Crash Logger SSE AE VR - PDB support.7z"],"Crash Logger");
  assert.equal(links["PGPatcher-1234-2-0.7z"],"PGPatcher");
  assert.equal(links["fcf3c32d-3729-4276-82aa-d3174643c470.7z"],undefined);
  const wrong=["Fallout4.esm","Patch.esp","Base.esp"];
  assert.equal(run("order",{plugins:wrong}).applied,false);
  assert.equal(run("undo",{snapshot:installed.snapshot}).profile.plugins.length,2);
  assert.throws(()=>run("undo",{snapshot:installed.snapshot}));
  run("enable",{name:"Patch"});
  put(join(profile,"plugins.txt"),wrong.map(p=>"*"+p).join("\n"));
  assert.equal(run("fix").profile.plugins[1].name,"Base.esp");
  assert.equal(run("order",{plugins:["Fallout4.esm","Base.esp","Patch.esp"]}).applied,true);

  const input=["initialize","tools/list","tools/call","tools/call"].map((method,id)=>
    JSON.stringify({jsonrpc:"2.0",id,method,params:{name:id===3?"fix":"inspect"}})).join("\n")+"\n";
  const managed = () => spawnSync(process.execPath,[join(import.meta.dirname,"server.mjs"),root,"--settings"],{input,encoding:"utf8"}).stdout.trim().split("\n").map(s=>JSON.parse(s));
  assert.equal(managed()[1].result.tools.length,0);
  assert.throws(()=>mcpAccess(root,"invalid"));
  mcpAccess(root,"read");
  assert.equal(managed()[1].result.tools.length,1);
  const proc=spawnSync(process.execPath,[join(import.meta.dirname,"server.mjs"),root],{input,encoding:"utf8"});
  assert.equal(proc.status,0,proc.stderr);
  const responses=proc.stdout.trim().split("\n").map(s=>JSON.parse(s));
  assert.equal(responses[1].result.tools.length,1);
  assert.equal(responses[2].result.isError,false);
  assert.equal(responses[3].error.code,-32602);
  mcpAccess(root,"trusted");
  assert.equal(managed()[1].result.tools.length,6);
  mcpAccess(root,"off");
  assert.equal(managed()[2].error.code,-32602);
  mcpAccess(root,"priority");
  const trusted=spawnSync(process.execPath,[join(import.meta.dirname,"server.mjs"),root,"--trusted"],{input,encoding:"utf8"});
  const replies=trusted.stdout.trim().split("\n").map(s=>JSON.parse(s));
  assert.equal(replies[1].result.tools.length,6);
  assert.equal(JSON.parse(replies[3].result.content[0].text).applied,true);
  put(join(game,"data/active.txt"),"Missing");
  assert.throws(()=>run("fix"),/active profile/);
});

