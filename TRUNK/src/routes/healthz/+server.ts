import {json} from '@sveltejs/kit';
import{GetPool}from'$lib/server/db';
export const GET=async()=>{try{await(await GetPool()).request().query('SELECT TOP(1) RoleId FROM dbo.Roles');return json({status:'ok'});}catch{return json({status:'unavailable'},{status:503});}};
