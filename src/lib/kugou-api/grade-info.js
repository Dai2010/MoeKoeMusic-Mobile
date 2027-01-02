'use strict';

const { cryptoMd5, cryptoRSAEncrypt, publicLiteRasKey } = require('../../../api/util/crypto.js');

const APPID = '3116';
const APPKEY = 'LnT6xpN3khm36zse0QzvmgTZ3waWdRSA';
const CLIENTVER = '10597';

async function gradeInfo(params = {}, useAxios) {
  const cookie = params.cookie || {};
  const token = params.token || cookie.token || '';
  const userid = Number(params.userid || cookie.userid || 0);
  const mid = params.mid || cookie.mid || cookie.KUGOU_API_MID || '';
  const uuid = params.uuid || cookie.uuid || cookie.KUGOU_API_GUID || '-';
  const dfid = params.dfid || cookie.dfid || '-';
  const type = params.type || 1;
  const clienttime = Math.floor(Date.now() / 1000);
  const key = cryptoMd5(`${APPID}${APPKEY}${CLIENTVER}${clienttime}`);
  const dataMap = { mid, type, uuid, userid };

  const isReport = params.d_sec != null && params.diff_sec != null;
  let payload;
  if (isReport) {
    const dSec = Number(params.d_sec);
    const diffSec = Number(params.diff_sec);
    const yType = params.y_type || 0;
    const mType = params.m_type || 0;
    const digest = cryptoMd5(`${dSec}${diffSec}${yType}${mType}`);
    payload = cryptoRSAEncrypt({ token, md5: digest }, publicLiteRasKey).toUpperCase();
    Object.assign(dataMap, {
      d_sec: dSec,
      diff_sec: diffSec,
      y_type: yType,
      m_type: mType,
    });
  } else {
    payload = cryptoRSAEncrypt(JSON.stringify({ clienttime, userid }), publicLiteRasKey).toUpperCase();
  }
  dataMap.p = payload;
  Object.assign(dataMap, {
    appid: APPID,
    clientver: CLIENTVER,
    clienttime,
    key,
  });

  return useAxios({
    baseURL: 'http://userinfo.user.kugou.com',
    url: '/v2/get_grade_info',
    method: 'POST',
    data: dataMap,
    params: { dfid },
    clearDefaultParams: true,
    notSignature: true,
    headers: {
      'Content-Type': 'text/plain; charset=ISO-8859-1',
      'User-Agent': `Android15-1070-${CLIENTVER}-201-0-get_user_grade_info-wifi`,
      'KG-THash': Math.floor(Math.random() * 0xfffffff)
        .toString(16)
        .padStart(7, '0'),
      'KG-Rec': '1',
      'KG-RC': '1',
    },
    cookie,
  });
}

module.exports = { gradeInfo };
