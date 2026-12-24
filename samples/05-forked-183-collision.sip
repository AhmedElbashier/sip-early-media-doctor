INVITE sip:+97142000123@192.0.2.5 SIP/2.0
Via: SIP/2.0/UDP 198.51.100.10:5060;branch=z9hG4bK-7c1e;rport
Max-Forwards: 70
From: "Caller" <sip:alice@example.invalid>;tag=a1b2c3
To: <sip:+97142000123@192.0.2.5>
Call-ID: em05-forked@198.51.100.10
CSeq: 1 INVITE
Contact: <sip:alice@198.51.100.10:5060>
Supported: 100rel, timer
Allow: INVITE, ACK, CANCEL, BYE, PRACK, UPDATE
Content-Type: application/sdp
Content-Length: 177

v=0
o=- 39201 39201 IN IP4 198.51.100.10
s=-
c=IN IP4 198.51.100.10
t=0 0
m=audio 16400 RTP/AVP 8 101
a=rtpmap:8 PCMA/8000
a=rtpmap:101 telephone-event/8000
a=sendrecv

SIP/2.0 100 Trying
Via: SIP/2.0/UDP 198.51.100.10:5060;branch=z9hG4bK-7c1e;rport;received=198.51.100.10
From: "Caller" <sip:alice@example.invalid>;tag=a1b2c3
To: <sip:+97142000123@192.0.2.5>
Call-ID: em05-forked@198.51.100.10
CSeq: 1 INVITE
Content-Length: 0


SIP/2.0 183 Session Progress
Via: SIP/2.0/UDP 198.51.100.10:5060;branch=z9hG4bK-7c1e;rport;received=198.51.100.10
From: "Caller" <sip:alice@example.invalid>;tag=a1b2c3
To: <sip:+97142000123@192.0.2.5>;tag=fork5a
Call-ID: em05-forked@198.51.100.10
CSeq: 1 INVITE
Contact: <sip:+97142000123@203.0.113.20:5060>
Require: 100rel
RSeq: 100201
Content-Type: application/sdp
Content-Length: 175

v=0
o=- 39201 39201 IN IP4 203.0.113.20
s=-
c=IN IP4 203.0.113.20
t=0 0
m=audio 21000 RTP/AVP 8 101
a=rtpmap:8 PCMA/8000
a=rtpmap:101 telephone-event/8000
a=sendonly

PRACK sip:+97142000123@203.0.113.20:5060 SIP/2.0
Via: SIP/2.0/UDP 198.51.100.10:5060;branch=z9hG4bK-pr2;rport
Max-Forwards: 70
From: "Caller" <sip:alice@example.invalid>;tag=a1b2c3
To: <sip:+97142000123@192.0.2.5>;tag=fork5a
Call-ID: em05-forked@198.51.100.10
CSeq: 2 PRACK
RAck: 100201 1 INVITE
Content-Length: 0


SIP/2.0 200 OK
Via: SIP/2.0/UDP 198.51.100.10:5060;branch=z9hG4bK-7c1e;rport;received=198.51.100.10
From: "Caller" <sip:alice@example.invalid>;tag=a1b2c3
To: <sip:+97142000123@192.0.2.5>;tag=fork5a
Call-ID: em05-forked@198.51.100.10
CSeq: 2 PRACK
Contact: <sip:+97142000123@203.0.113.20:5060>
Content-Length: 0


SIP/2.0 183 Session Progress
Via: SIP/2.0/UDP 198.51.100.10:5060;branch=z9hG4bK-7c1e;rport;received=198.51.100.10
From: "Caller" <sip:alice@example.invalid>;tag=a1b2c3
To: <sip:+97142000123@192.0.2.5>;tag=fork5b
Call-ID: em05-forked@198.51.100.10
CSeq: 1 INVITE
Contact: <sip:+97142000123@203.0.113.20:5060>
Require: 100rel
RSeq: 550871
Content-Type: application/sdp
Content-Length: 175

v=0
o=- 39201 39201 IN IP4 203.0.113.77
s=-
c=IN IP4 203.0.113.77
t=0 0
m=audio 22400 RTP/AVP 8 101
a=rtpmap:8 PCMA/8000
a=rtpmap:101 telephone-event/8000
a=sendonly

PRACK sip:+97142000123@203.0.113.20:5060 SIP/2.0
Via: SIP/2.0/UDP 198.51.100.10:5060;branch=z9hG4bK-pr3;rport
Max-Forwards: 70
From: "Caller" <sip:alice@example.invalid>;tag=a1b2c3
To: <sip:+97142000123@192.0.2.5>;tag=fork5b
Call-ID: em05-forked@198.51.100.10
CSeq: 3 PRACK
RAck: 550871 1 INVITE
Content-Length: 0


SIP/2.0 200 OK
Via: SIP/2.0/UDP 198.51.100.10:5060;branch=z9hG4bK-7c1e;rport;received=198.51.100.10
From: "Caller" <sip:alice@example.invalid>;tag=a1b2c3
To: <sip:+97142000123@192.0.2.5>;tag=fork5b
Call-ID: em05-forked@198.51.100.10
CSeq: 3 PRACK
Contact: <sip:+97142000123@203.0.113.20:5060>
Content-Length: 0


SIP/2.0 200 OK
Via: SIP/2.0/UDP 198.51.100.10:5060;branch=z9hG4bK-7c1e;rport;received=198.51.100.10
From: "Caller" <sip:alice@example.invalid>;tag=a1b2c3
To: <sip:+97142000123@192.0.2.5>;tag=fork5b
Call-ID: em05-forked@198.51.100.10
CSeq: 1 INVITE
Contact: <sip:+97142000123@203.0.113.20:5060>
Content-Type: application/sdp
Content-Length: 175

v=0
o=- 39201 39201 IN IP4 203.0.113.77
s=-
c=IN IP4 203.0.113.77
t=0 0
m=audio 22400 RTP/AVP 8 101
a=rtpmap:8 PCMA/8000
a=rtpmap:101 telephone-event/8000
a=sendrecv

ACK sip:+97142000123@203.0.113.20:5060 SIP/2.0
Via: SIP/2.0/UDP 198.51.100.10:5060;branch=z9hG4bK-ack;rport
Max-Forwards: 70
From: "Caller" <sip:alice@example.invalid>;tag=a1b2c3
To: <sip:+97142000123@192.0.2.5>;tag=fork5b
Call-ID: em05-forked@198.51.100.10
CSeq: 1 ACK
Content-Length: 0

