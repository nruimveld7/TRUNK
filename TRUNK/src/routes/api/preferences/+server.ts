import{error,json}from'@sveltejs/kit';
import{GetPool}from'$lib/server/db';
import type{RequestHandler}from'./$types';
export const PATCH:RequestHandler=async({locals,request})=>{if(!locals.user)throw error(401,'Unauthorized');const body=await request.json();if(!['system','dark','light'].includes(body.themePreference))throw error(400,'Invalid theme preference');await(await GetPool()).request().input('userOid',locals.user.id).input('theme',body.themePreference).query('UPDATE dbo.Users SET ThemePreference=@theme,UpdatedAt=SYSUTCDATETIME() WHERE UserOid=@userOid');return json({ok:true});};
