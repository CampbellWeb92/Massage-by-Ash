import { createClient } from "npm:@supabase/supabase-js@2.89.0";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const json = (data: unknown, status=200) => new Response(JSON.stringify(data), { status, headers:{...cors,"Content-Type":"application/json"} });
const url=Deno.env.get("SUPABASE_URL")||"";
const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
const phone=(value:unknown)=>typeof value==="string" && /^[1-9][0-9]{7,14}$/.test(value);
const token=(value:unknown)=>typeof value==="string" && /^[a-f0-9]{64}$/.test(value);
const str=(v:unknown,n:number)=>typeof v==="string"&&v.trim().length>0&&v.length<=n;
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 try{
   const raw=await req.text();
   if(raw.length>6000)return json({error:"Request too large"},413);
   const p=JSON.parse(raw);
   if(!p||typeof p!=="object")return json({error:"Invalid request"},400);
   if(p.action==="login"){
     if(!phone(p.phone)||!str(p.code,50))return json({error:"Enter your WhatsApp number and complete access code."},400);
     const {data,error}=await db.rpc("mba_fans_edge_login",{p_phone:p.phone,p_code:p.code});
     if(error){console.error("Gallery login query failed",error.code);return json({error:"Gallery is temporarily unavailable. Please try again shortly."},503);}
     if(!data?.token)return json({error:"Invalid or expired access code. Please check your WhatsApp number and code."},401);
     return json(data);
   }
   if(p.action==="request"){
     if(!["payment","recovery"].includes(p.kind)||!phone(p.phone)||!str(p.name,100))return json({error:"Enter your name and valid WhatsApp number."},400);
     if(p.kind==="payment"&&(!["Instant EFT","PayShap"].includes(p.method)||!str(p.reference,150)))return json({error:"Enter your payment method and bank reference."},400);
     const {data,error}=await db.rpc("mba_fans_edge_request",{p_kind:p.kind,p_name:p.name,p_phone:p.phone,p_method:p.kind==="payment"?p.method:null,p_reference:p.kind==="payment"?p.reference:null});
     if(error){console.error("Gallery request query failed",error.code);return json({error:error.code==="P0001"?error.message:"Unable to save request. Please try again or contact Ash via WhatsApp."},400);}
     return json(data);
   }
   if(!token(p.token))return json({error:"Please sign in with your gallery access code."},401);
   if(p.action==="logout"){
     const {error}=await db.rpc("mba_fans_edge_logout",{p_token:p.token});
     return error?json({error:"Unable to end the server session."},503):json({ok:true});
   }
   const expiry=await db.rpc("mba_fans_edge_session",{p_token:p.token});
   if(expiry.error){console.error("Gallery session query failed",expiry.error.code);return json({error:"Unable to check gallery access. Please try again."},503);}
   if(!expiry.data)return json({error:"Gallery access has expired or has been revoked. Enter your current code."},401);
   if(p.action==="session")return json({expires_at:expiry.data});
   if(p.action==="image"){
     if(typeof p.id!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(p.id)||!["thumb","full"].includes(p.size))return json({error:"Invalid photograph."},400);
     const row=await db.from("mba_fans_photos").select("id").eq("id",p.id).maybeSingle();
     if(row.error||!row.data)return json({error:"Photograph unavailable."},404);
     let result=await db.storage.from("mba-fans-private").download(p.size+"/"+p.id+".webp");
     if(result.error&&p.size==="thumb")result=await db.storage.from("mba-fans-private").download("full/"+p.id+".webp");
     if(result.error||!result.data){console.error("Private gallery image unavailable");return json({error:"Photograph unavailable. Please contact Ash."},404);}
     return new Response(result.data,{status:200,headers:{...cors,"Content-Type":"image/webp","X-Content-Type-Options":"nosniff"}});
   }
   return json({error:"Unknown operation"},400);
 }catch(e){console.error("Gallery request failed");return json({error:"Unable to complete request. Please try again."},503);}
});
