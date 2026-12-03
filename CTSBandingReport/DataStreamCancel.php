<?php
require_once('DataStreamState.php');
require_once('DataStreamCommon.php');

ds_json_headers();
$token = isset($_GET['token']) ? $_GET['token'] : '';
DataStreamDeleteState($token);
ds_json_send(array('ok' => true));
