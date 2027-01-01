#!/usr/bin/env node
// App Store Connect helper for the TestFlight workflow (.github/workflows/testflight.yml).
// No dependencies. Authenticates with an App Store Connect API key (JWT, ES256).
//
// Signing model: every CI run creates its OWN short-lived Apple Distribution
// certificate from a key generated on the runner, builds and uploads, then
// revokes it. No signing key or certificate is stored anywhere (not in GitHub,
// not in chat). Builds already uploaded to TestFlight are unaffected by the
// revocation (Apple re-signs them).
//
// Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (path to the .p8 file)
//
//   node asc.mjs check <bundleId>                    verify key + app record exist
//   node asc.mjs bundle-id <bundleId>                print bundle-id resource id (register if missing)
//   node asc.mjs create-cert <csr.pem> <out.cer>     prints certificate id
//   node asc.mjs create-profile <name> <bundleResId> <certId> <out.mobileprovision>   prints profile id
//   node asc.mjs prune-profiles <namePrefix>         delete leftover CI profiles
//   node asc.mjs cleanup <certId|-> <profileId|->    revoke cert, delete profile
//   node asc.mjs inspect <bundleId>                  read-only: versions, builds, listing text, screenshots
//   node asc.mjs prepare <bundleId> <version> <build> <storeDir>   create/update the version page; does not submit
//   node asc.mjs submit <bundleId> <version> <build>               send that prepared version to App Review
//   node asc.mjs pbx-manual <project.pbxproj> <configId> <teamId> <profileName>
import crypto from 'node:crypto'
import fs from 'node:fs'

const API = 'https://api.appstoreconnect.apple.com/v1'
const b64url = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')

export function makeJwt({ keyId, issuerId, privateKeyPem, now = Math.floor(Date.now() / 1000) }) {
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }))
  const payload = b64url(JSON.stringify({ iss: issuerId, iat: now, exp: now + 15 * 60, aud: 'appstoreconnect-v1' }))
  const sig = crypto.sign('sha256', Buffer.from(`${header}.${payload}`), { key: privateKeyPem, dsaEncoding: 'ieee-p1363' })
  return `${header}.${payload}.${b64url(sig)}`
}

function token() {
  const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH } = process.env
  if (!ASC_KEY_ID || !ASC_ISSUER_ID || !ASC_KEY_PATH) die('ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH must be set.')
  return makeJwt({ keyId: ASC_KEY_ID, issuerId: ASC_ISSUER_ID, privateKeyPem: fs.readFileSync(ASC_KEY_PATH, 'utf8') })
}

async function api(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (res.status === 204) return null
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    const detail = (json.errors || []).map((e) => `${e.title}: ${e.detail}`).join('; ') || res.statusText
    const err = new Error(`App Store Connect ${method} ${path.split('?')[0]} → ${res.status}: ${detail}`)
    err.status = res.status
    throw err
  }
  return json
}

function die(msg) { console.error(`::error::${msg}`); process.exit(1) }

const RELEASED = new Set(['READY_FOR_SALE', 'REPLACED_WITH_NEW_VERSION', 'REMOVED_FROM_SALE', 'DEVELOPER_REMOVED_FROM_SALE'])
const EDITABLE = new Set(['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY'])

async function loadVersions(bundleId) {
  const app = (await api('GET', `/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`)).data[0]
  if (!app) die(`No app with bundle ID ${bundleId}`)
  const versions = (await api('GET', `/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=20`)).data
  const busy = versions.find((v) => !RELEASED.has(v.attributes.appStoreState) && !EDITABLE.has(v.attributes.appStoreState))
  if (busy) die(`Version ${busy.attributes.versionString} is ${busy.attributes.appStoreState}. Finish or cancel that first.`)
  return { app, versions, editable: versions.find((v) => EDITABLE.has(v.attributes.appStoreState)) }
}

async function findBuild(appId, version, buildNumber) {
  // Apple needs 5–15 minutes to process an upload, so wait for it here.
  const find = async () => (await api('GET', `/builds?filter[app]=${appId}&filter[version]=${encodeURIComponent(buildNumber)}&filter[preReleaseVersion.version]=${encodeURIComponent(version)}`)).data[0]
  const minutes = Number(process.env.ASC_WAIT_MINUTES ?? 25)
  const until = Date.now() + minutes * 60000
  let b = await find()
  while ((!b || b.attributes.processingState === 'PROCESSING') && Date.now() < until) {
    console.log(`Apple is still processing build ${buildNumber}. Checking again in 30 seconds.`)
    await new Promise((r) => setTimeout(r, 30000))
    b = await find()
  }
  if (!b) die(`Build ${version} (${buildNumber}) is not in App Store Connect after ${minutes} minutes. Check the build number.`)
  if (b.attributes.processingState !== 'VALID') die(`Build ${buildNumber} is ${b.attributes.processingState}.`)
  return b
}

const [cmd, ...args] = process.argv.slice(2)
const commands = {
  async check(bundleId) {
    let apps
    try { apps = await api('GET', `/apps?filter[bundleId]=${encodeURIComponent(bundleId)}&fields[apps]=name,bundleId`) }
    catch (e) {
      if (e.status === 401) die('App Store Connect rejected the API key. Check the ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_P8 secrets.')
      if (e.status === 403) die('The API key does not have enough access. Create it with the Admin role.')
      throw e
    }
    if (!apps.data.length) die(`No app with bundle ID ${bundleId} in App Store Connect yet. Create it: App Store Connect → Apps → + → New App.`)
    console.log(`App Store Connect OK: "${apps.data[0].attributes.name}" (${bundleId})`)
  },

  // Read-only. The repository's Actions logs may be public, so contact details
  // and demo-account credentials are reported only as set / not set.
  async inspect(bundleId) {
    const out = (label, v) => console.log(`${label}: ${typeof v === 'string' ? v : JSON.stringify(v, null, 1)}`)
    const app = (await api('GET', `/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`)).data[0]
    if (!app) die(`No app with bundle ID ${bundleId}`)
    out('APP', app.attributes)
    const versions = (await api('GET', `/apps/${app.id}/appStoreVersions?limit=20`)).data
    for (const v of versions) {
      out('VERSION', v.attributes)
      const build = await api('GET', `/appStoreVersions/${v.id}/build`).catch(() => null)
      out('  BUILD', build?.data ? build.data.attributes.version : 'none')
      for (const l of (await api('GET', `/appStoreVersions/${v.id}/appStoreVersionLocalizations`)).data) {
        out('  LISTING', l.attributes)
        for (const set of (await api('GET', `/appStoreVersionLocalizations/${l.id}/appScreenshotSets`)).data) {
          const shots = (await api('GET', `/appScreenshotSets/${set.id}/appScreenshots`)).data
          out('  SCREENSHOTS', `${set.attributes.screenshotDisplayType} × ${shots.length}: ${shots.map((x) => x.attributes.fileName).join(', ')}`)
        }
      }
      const r = (await api('GET', `/appStoreVersions/${v.id}/appStoreReviewDetail`).catch(() => null))?.data?.attributes
      out('  REVIEW DETAIL', r ? { contact: !!(r.contactEmail && r.contactPhone && r.contactFirstName), demoRequired: r.demoAccountRequired, demoName: !!r.demoAccountName, demoPassword: !!r.demoAccountPassword, notes: !!r.notes } : 'none')
    }
    for (const i of (await api('GET', `/apps/${app.id}/appInfos`)).data) {
      out('APP INFO', i.attributes)
      for (const l of (await api('GET', `/appInfos/${i.id}/appInfoLocalizations`)).data) out('  INFO TEXT', l.attributes)
    }
    for (const b of (await api('GET', `/builds?filter[app]=${app.id}&limit=20&sort=-uploadedDate&fields[builds]=version,uploadedDate,processingState,expired,buildAudienceType`)).data) out('UPLOADED', b.attributes)
    for (const r of (await api('GET', `/reviewSubmissions?filter[app]=${app.id}&limit=20`)).data) out('SUBMISSION', r.attributes)
  },

  // Fills in the version page: text from app/store/ and the chosen build. Keeps
  // the release setting, screenshots, contact and demo details already there.
  async prepare(bundleId, version, buildNumber, storeDir) {
    const { app, versions, editable } = await loadVersions(bundleId)
    const build = await findBuild(app.id, version, buildNumber)
    const released = versions.some((v) => RELEASED.has(v.attributes.appStoreState))
    let target = editable
    if (target && target.attributes.versionString !== version) {
      console.log(`Renaming unreleased version ${target.attributes.versionString} → ${version}`)
      await api('PATCH', `/appStoreVersions/${target.id}`, { data: { type: 'appStoreVersions', id: target.id, attributes: { versionString: version } } })
    } else if (!target) {
      const last = versions.find((v) => RELEASED.has(v.attributes.appStoreState)) || versions[0]
      const attributes = { platform: 'IOS', versionString: version, releaseType: last?.attributes.releaseType === 'AFTER_APPROVAL' ? 'AFTER_APPROVAL' : 'MANUAL' }
      target = (await api('POST', '/appStoreVersions', { data: { type: 'appStoreVersions', attributes, relationships: { app: { data: { type: 'apps', id: app.id } } } } })).data
      console.log(`Created version ${version} (release: ${attributes.releaseType})`)
    }
    const text = (f) => fs.readFileSync(`${storeDir}/${f}.txt`, 'utf8').trim()
    const attributes = { description: text('description'), promotionalText: text('promotional-text') }
    // Apple refuses What's New on an app's first release.
    if (released) attributes.whatsNew = text('whats-new')
    const loc = (await api('GET', `/appStoreVersions/${target.id}/appStoreVersionLocalizations`)).data.find((l) => l.attributes.locale === 'en-US')
    if (!loc) die('No English (U.S.) listing on this version.')
    await api('PATCH', `/appStoreVersionLocalizations/${loc.id}`, { data: { type: 'appStoreVersionLocalizations', id: loc.id, attributes } })
    await api('PATCH', `/appStoreVersions/${target.id}/relationships/build`, { data: { type: 'builds', id: build.id } })
    console.log(`Prepared ${version} (${buildNumber}). What's New: ${released ? 'set' : 'not used on a first release'}. NOT submitted.`)
  },

  async submit(bundleId, version, buildNumber) {
    const { app, editable } = await loadVersions(bundleId)
    if (editable?.attributes.versionString !== version) die(`Version ${version} is not ready to submit. Run "prepare" first.`)
    const attached = (await api('GET', `/appStoreVersions/${editable.id}/build`)).data
    if (attached?.attributes.version !== String(buildNumber)) die(`Version ${version} has build ${attached?.attributes.version || 'none'}, not ${buildNumber}.`)
    const open = (await api('GET', `/reviewSubmissions?filter[app]=${app.id}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW`)).data[0]
    const sub = open || (await api('POST', '/reviewSubmissions', { data: { type: 'reviewSubmissions', attributes: { platform: 'IOS' }, relationships: { app: { data: { type: 'apps', id: app.id } } } } })).data
    const items = (await api('GET', `/reviewSubmissions/${sub.id}/items?include=appStoreVersion`)).data
    const ids = items.map((i) => i.relationships?.appStoreVersion?.data?.id)
    if (ids.some((id) => id !== editable.id)) die('The open review submission holds something else. Check it in App Store Connect.')
    if (!ids.length) {
      await api('POST', '/reviewSubmissionItems', { data: { type: 'reviewSubmissionItems', relationships: { reviewSubmission: { data: { type: 'reviewSubmissions', id: sub.id } }, appStoreVersion: { data: { type: 'appStoreVersions', id: editable.id } } } } })
    }
    const res = await api('PATCH', `/reviewSubmissions/${sub.id}`, { data: { type: 'reviewSubmissions', id: sub.id, attributes: { submitted: true } } })
    console.log(`Submitted ${version} (${buildNumber}): ${res.data.attributes.state}`)
  },

  async 'bundle-id'(identifier) {
    const found = await api('GET', `/bundleIds?filter[identifier]=${encodeURIComponent(identifier)}&limit=200`)
    const exact = found.data.find((b) => b.attributes.identifier === identifier)
    if (exact) return console.log(exact.id)
    const created = await api('POST', '/bundleIds', { data: { type: 'bundleIds', attributes: { identifier, name: 'OBEY TOOLS', platform: 'IOS' } } })
    console.log(created.data.id)
  },

  async 'create-cert'(csrPath, outPath) {
    const csrContent = fs.readFileSync(csrPath, 'utf8').replace(/-----[^-]+-----|\s/g, '')
    let res
    try {
      res = await api('POST', '/certificates', { data: { type: 'certificates', attributes: { certificateType: 'DISTRIBUTION', csrContent } } })
    } catch (e) {
      if (/maximum|limit/i.test(e.message)) die('Apple’s limit on distribution certificates was reached. In Certificates, Identifiers & Profiles → Certificates, revoke old "Apple Distribution" certificates you no longer use, then re-run.')
      throw e
    }
    fs.writeFileSync(outPath, Buffer.from(res.data.attributes.certificateContent, 'base64'))
    console.log(res.data.id)
  },

  async 'create-profile'(name, bundleResId, certId, outPath) {
    const res = await api('POST', '/profiles', {
      data: {
        type: 'profiles',
        attributes: { name, profileType: 'IOS_APP_STORE' },
        relationships: {
          bundleId: { data: { type: 'bundleIds', id: bundleResId } },
          certificates: { data: [{ type: 'certificates', id: certId }] },
        },
      },
    })
    fs.writeFileSync(outPath, Buffer.from(res.data.attributes.profileContent, 'base64'))
    console.log(res.data.id)
  },

  async 'prune-profiles'(prefix) {
    const res = await api('GET', `/profiles?filter[profileType]=IOS_APP_STORE&limit=200&fields[profiles]=name`)
    for (const p of res.data.filter((p) => p.attributes.name.startsWith(prefix))) {
      await api('DELETE', `/profiles/${p.id}`).catch((e) => console.warn(e.message))
      console.log(`removed leftover profile ${p.attributes.name}`)
    }
  },

  async cleanup(certId, profileId) {
    if (profileId && profileId !== '-') await api('DELETE', `/profiles/${profileId}`).then(() => console.log('profile deleted')).catch((e) => console.warn(e.message))
    if (certId && certId !== '-') await api('DELETE', `/certificates/${certId}`).then(() => console.log('temporary certificate revoked')).catch((e) => console.warn(e.message))
  },

  // Switch ONLY the app target's Release configuration to manual signing for CI.
  // (Command-line overrides would also hit the Swift package targets and fail.)
  async 'pbx-manual'(pbxPath, configId, teamId, profileName) {
    let s = fs.readFileSync(pbxPath, 'utf8')
    const start = s.indexOf(`${configId} /* Release */ = {`)
    if (start < 0) die(`Build configuration ${configId} not found in ${pbxPath}`)
    const end = s.indexOf('name = Release;', start)
    let block = s.slice(start, end)
    if (!block.includes('CODE_SIGN_STYLE = Automatic;')) die('Expected CODE_SIGN_STYLE = Automatic in the App Release configuration.')
    block = block.replace('CODE_SIGN_STYLE = Automatic;', [
      'CODE_SIGN_STYLE = Manual;',
      'CODE_SIGN_IDENTITY = "Apple Distribution";',
      '"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "Apple Distribution";',
      `DEVELOPMENT_TEAM = ${teamId};`,
      `PROVISIONING_PROFILE_SPECIFIER = "${profileName}";`,
    ].join('\n\t\t\t\t'))
    fs.writeFileSync(pbxPath, s.slice(0, start) + block + s.slice(end))
    console.log('App target Release configuration set to manual signing')
  },
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!commands[cmd]) die(`Unknown command "${cmd}". See header of ${process.argv[1]}.`)
  commands[cmd](...args).catch((e) => die(e.message))
}
