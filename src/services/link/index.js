/* eslint-disable max-classes-per-file */
const { Configuration } = require('@hpi-schul-cloud/commons');
const queryString = require('qs');
const service = require('../../utils/feathers-mongoose');
const { static: staticContent } = require('@feathersjs/express');
const path = require('path');
const { BadRequest } = require('@feathersjs/errors');

const logger = require('../../logger');
const { LinkModel } = require('./link-model');
const hooks = require('./hooks');

module.exports = function setup() {
	const app = this;

	const options = {
		Model: LinkModel,
		paginate: {
			default: 10000,
			max: 10000,
		},
		lean: true,
	};

	let linkService = service(options);

	function redirectToTarget(req, res, next) {
		if (req.method === 'GET' && !req.query.target) {
			// capture these requests and issue a redirect
			// const linkId = req.params.__feathersId;
			const linkId = req.lookup.params.__id;
			linkService
				.get(linkId)
				.then((data) => {
					if (data.data || req.query.includeShortId) {
						const [url, query] = data.target.split('?');
						const queryObject = queryString.parse(query || '');
						queryObject.link = data._id;
						if (req.query && req.query.redirect === 'false' && data.target) {
							return res.send({ target: data.target });
						}
						res.redirect(`${url}?${queryString.stringify(queryObject)}`);
					} else {
						res.redirect(data.target);
					}
				})
				.catch((err) => {
					logger.warning(err);
					res.status(500).send(err);
				});
		} else {
			delete req.query.includeShortId;
			next();
		}
	}

	class RegistrationLinkService {
		constructor(options) {
			this.options = options || {};
			this.docs = {};
		}

		/**
		 * Generates short registration link, optionally with user hash.
		 * @param {String} data.role user role = "teacher" / "student"
		 * @param {Boolean} data.save hash will be generated with URI-safe characters
		 * @param {Boolean} data.patchUser hash will be patched into the user (DB)
		 * @param {String} data.host urrent webaddress from client
		 * @param {String} data.schoolId users schoolId
		 * @param {String} data.toHash optional, user account mail for hash generation
		 */
		async create(data, params) {
			const linkData = {};
			if (data.hash) {
				linkData.hash = data.hash;
			} else if (data.toHash) {
				try {
					const user = ((await app.service('users').find({ query: { email: data.toHash } })) || {}).data[0];
					if (user && user.importHash) linkData.hash = user.importHash;
					else {
						if (user) {
							const account = await app.service('nest-account-service').findByUserId(user._id.toString());
							if (account && account.userId) {
								throw new BadRequest(`User already has an account.`);
							}
						}

						const generatedHash = await app.service('hash').create(data);
						linkData.hash = generatedHash;
					}
				} catch (err) {
					logger.warning(err);
					return Promise.reject(new Error(`Fehler beim Generieren des Hashes. ${err}`));
				}
			}

			// base link
			if (data.role === 'student' || (data.role.name && data.role.name === 'student')) {
				linkData.link = `${data.host || Configuration.get('HOST')}/registration/${data.schoolId}`;
			} else {
				linkData.link = `${data.host || Configuration.get('HOST')}/registration/${data.schoolId}/byemployee`;
			}
			if (linkData.hash) linkData.link += `?importHash=${linkData.hash}`;

			// remove possible double-slashes in url except the protocol ones
			linkData.link = linkData.link.replace(/(https?:\/\/)|(\/)+/g, '$1$2');

			// removed shortLinking for registration links
			// TODO remove shortLink property for now
			linkData.shortLink = linkData.link;

			return linkData;
		}
	}

	app.use('/link/api', staticContent(path.join(__dirname, '/docs/openapi.yaml')));

	app.use('/link', redirectToTarget, linkService);
	app.use('/registrationlink', new RegistrationLinkService());

	linkService = app.service('/link');
	linkService.hooks(hooks);
};
