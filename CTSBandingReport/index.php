<!DOCTYPE html>
<html>
  <head>
    <link rel="icon" href="SDILogo.ico" type="image/x-icon" />
    <link rel="shortcut icon" href="SDILogo.ico" type="image/x-icon" />
    <meta http-equiv="refresh" content="0; url='http://172.28.69.33/hotmill/CTSBandingReport/CTSBandingReport.php'" />
	<DIV id="demo" style="position:absolute; font:20pt sans-serif,Verdana; text-align:center; top:20%; left:50%; transform:translate(-50%,0%);"></DIV>
	<DIV id="error" style="display:none; position:absolute; font:20pt sans-serif,Verdana; text-align:center; top:30%; left:50%; transform:translate(-50%,0%);"><a href="http://172.28.69.33/hotmill/CTSBandingReport/CTSBandingReport.php">Please follow this link!</a></DIV>
	<script>
	var timeout = 5;
	document.getElementById("demo").innerHTML = 'Looking for the banding report?<br>Redirecting in ' + timeout;
	var x = setInterval(function(){
		if(timeout > 0)
		{
			timeout --;
			document.getElementById("demo").innerHTML = 'Looking for the banding report?<br>Redirecting in ' + timeout;
		}else
		{
			document.getElementById("demo").innerHTML = 'Still here?';
			document.getElementById("error").style.display = 'block';
		}
	}, 1000);
	</script>
  </head>
	<BODY>
		<div id = 'Logo' style = 'float:right;'>
			<a id = 'HotMillWebpageLink' href = "http://172.28.64.228">
				<img src = "../images/sdi.jpg" width = "199" height="46" alt="SDI Logo"></img>
			</a>
		</div>
	</BODY>
</html>
