// Englische Texte, nach Bereichen getrennt. Schluessel ist der deutsche Text.
import { app } from './app'
import { chat } from './chat'
import { common } from './common'
import { mail } from './mail'
import { menus } from './menus'
import { pim } from './pim'
import { search } from './search'
import { server } from './server'
import { shared } from './shared'
import { update } from './update'
import { journal } from './journal' // [feature:journal]
import { dashboard } from './dashboard'
import { pgp } from './pgp'
import { pimcontacts } from './pimcontacts'
import { pimmail } from './pimmail'
import { pimplan } from './pimplan'
import { pimnotes } from './pimnotes'
import { audio } from './audio'
import { imports } from './imports'
import { tresor } from './tresor'
import { dms } from './dms'
import { recipescan } from './recipescan'
import { plainbackup } from './plainbackup'
import { plugins } from './plugins'
import { gallerytile } from './gallerytile'
import { mailsnippets } from './mailsnippets' // [feature:mailsnippets]
import { savemode } from './savemode' // [feature:savemode]
import { photoexport } from './photoexport' // [feature:photoexport]
import { mailaccountoff } from './mailaccountoff' // [feature:mailaccountoff]
import { junklock } from './junklock' // [feature:junklock]
import { rulecopyread } from './rulecopyread' // [feature:rulecopyread]
import { household } from './household' // [feature:household]
import { inventory } from './inventory' // [feature:hhitems]
import { hhaiadmin } from './hhaiadmin' // [feature:hhaiadmin]
import { hhitemsai } from './hhitemsai' // [feature:hhitemsai]
import { headlines } from './headlines' // [feature:headlines]
import { headviews } from './headviews' // [feature:headviews]
import { galmedium } from './galmedium' // [feature:galmedium]
import { emergrant } from './emergrant' // [feature:emergrant]
import { emeralarm } from './emeralarm' // [feature:emeralarm]
import { mailtocolumn } from './mailtocolumn' // [feature:mailtocolumn]
import { catchalldomains } from './catchalldomains' // [feature:catchalldomains]
import { mailsignatures } from './mailsignatures' // [feature:mailsignatures]
import { mailavatarfilter } from './mailavatarfilter' // [feature:mailavatarfilter]
import { mailthreads } from './mailthreads' // [feature:mailthreads]
import { mailaireply } from './mailaireply' // [feature:mailaireply]
import { gatekeeper } from './gatekeeper' // [feature:gatekeeper]
import { proxyconfirm } from './proxyconfirm' // [feature:proxyconfirm]
import { publicurl } from './publicurl' // [feature:publicurl]
import { lenscorr } from './lenscorr' // [feature:lenscorr]
import { panes3 } from './panes3' // [feature:panes3]
import { gallerynav } from './gallerynav' // [feature:gallerynav]
import { journalnav } from './journalnav' // [feature:journalnav]
import { dmspreview } from './dmspreview' // [feature:dmspreview]
import { lenslib } from './lenslib' // [feature:lenslib]
import { adminclean } from './adminclean' // [feature:adminclean]
import { uploadlimit } from './uploadlimit' // [feature:uploadlimit]
import { attpreview } from './attpreview' // [feature:attpreview]
import { officejwthint } from './officejwthint' // [feature:officejwthint]
import { sftptrust } from './sftptrust' // [feature:sftptrust]
import { journalbook } from './journalbook' // [feature:journalbook]
import { photodbfirst } from './photodbfirst' // [feature:photodbfirst]
import { dmsreclass } from './dmsreclass' // [feature:dmsreclass]
import { mailfavgroup } from './mailfavgroup' // [feature:mailfavgroup]
import { adminapps } from './adminapps' // [feature:adminapps]
import { modgroups } from './modgroups' // [feature:modgroups]

export const en: Record<string, string> = Object.assign({}, shared, chat, common, app, mail, pim, server, menus, search, update, dashboard, pgp, pimcontacts, pimmail, pimplan, pimnotes, audio, tresor, imports, dms, recipescan, plainbackup, plugins, gallerytile,
  journal, // [feature:journal]
  mailsnippets, // [feature:mailsnippets]
  savemode, // [feature:savemode]
  photoexport, // [feature:photoexport]
  mailaccountoff, // [feature:mailaccountoff]
  junklock, // [feature:junklock]
  rulecopyread, // [feature:rulecopyread]
  household, // [feature:household]
  inventory, // [feature:hhitems]
  hhaiadmin, // [feature:hhaiadmin]
  hhitemsai, // [feature:hhitemsai]
  headlines, // [feature:headlines]
  headviews, // [feature:headviews]
  galmedium, // [feature:galmedium]
  emergrant, // [feature:emergrant]
  emeralarm, // [feature:emeralarm]
  mailtocolumn, // [feature:mailtocolumn]
  catchalldomains, // [feature:catchalldomains]
  mailsignatures, // [feature:mailsignatures]
  mailavatarfilter, // [feature:mailavatarfilter]
  mailthreads, // [feature:mailthreads]
  mailaireply, // [feature:mailaireply]
  gatekeeper, // [feature:gatekeeper]
  proxyconfirm, // [feature:proxyconfirm]
  publicurl, // [feature:publicurl]
  lenscorr, // [feature:lenscorr]
  panes3, // [feature:panes3]
  gallerynav, // [feature:gallerynav]
  journalnav, // [feature:journalnav]
  dmspreview, // [feature:dmspreview]
  lenslib, // [feature:lenslib]
  uploadlimit, // [feature:uploadlimit]
  attpreview, // [feature:attpreview]
  officejwthint, // [feature:officejwthint]
  adminclean, // [feature:adminclean]
  sftptrust, // [feature:sftptrust]
  journalbook, // [feature:journalbook]
  photodbfirst, // [feature:photodbfirst]
  dmsreclass, // [feature:dmsreclass]
  mailfavgroup, // [feature:mailfavgroup]
  adminapps, // [feature:adminapps]
  modgroups, // [feature:modgroups]
)
