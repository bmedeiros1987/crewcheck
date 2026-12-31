"""Fail closed if the packaged Life QA app can reach anything but local reminders."""
import re
import sys
import xml.etree.ElementTree as ET

A = '{http://schemas.android.com/apk/res/android}'
root, package = ET.parse(sys.argv[1]).getroot(), sys.argv[2]
assert re.fullmatch(r'com\.crewcheck\.app\.lifeqa[0-9]{8,20}r[0-9]{1,5}', package) and root.get('package') == package
assert {c.tag for c in root} <= {'uses-sdk', 'uses-permission', 'application', 'uses-feature', 'supports-screens'}
permissions = sorted(n.get(A + 'name') for n in root.findall('uses-permission'))
assert permissions == ['android.permission.POST_NOTIFICATIONS', 'android.permission.SCHEDULE_EXACT_ALARM'], permissions
app, = root.findall('application')
assert app.get(A + 'name') is None and app.get(A + 'allowBackup') == 'false'
components = sorted((c.tag, c.get(A + 'name'), c.get(A + 'exported')) for c in app)
assert components == [('activity', 'com.crewcheck.app.LifeReminderQaActivity', 'true'),
                      ('receiver', 'com.crewcheck.app.CrewCheckNotificationReceiver', 'false')], components
print('PASS isolated Life QA manifest: no network, account, store or production component')
