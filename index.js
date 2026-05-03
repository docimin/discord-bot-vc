import "dotenv/config";
import {
	entersState,
	getVoiceConnection,
	joinVoiceChannel,
	VoiceConnectionDisconnectReason,
	VoiceConnectionStatus,
} from "@discordjs/voice";
import {
	Client,
	GatewayIntentBits,
	MessageFlags,
	SlashCommandBuilder,
} from "discord.js";

const { DISCORD_TOKEN, GUILD_ID, VOICE_CHANNEL_ID, AUTHORIZED_USER_IDS } =
	process.env;

if (!DISCORD_TOKEN || !GUILD_ID) {
	throw new Error("Missing DISCORD_TOKEN or GUILD_ID in env");
}

const authorized = new Set(
	(AUTHORIZED_USER_IDS ?? "")
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean),
);

const client = new Client({
	intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});

const commands = [
	new SlashCommandBuilder()
		.setName("come")
		.setDescription("Move the bot to your current voice channel"),
	new SlashCommandBuilder()
		.setName("leave")
		.setDescription("Disconnect the bot from voice"),
	new SlashCommandBuilder()
		.setName("where")
		.setDescription("Show the bot's current voice channel"),
	new SlashCommandBuilder()
		.setName("rename")
		.setDescription("Change the bot's nickname")
		.addStringOption((o) =>
			o
				.setName("name")
				.setDescription("New nickname (omit to reset)")
				.setMaxLength(32),
		),
].map((c) => c.toJSON());

function connect(guild, channelId) {
	const existing = getVoiceConnection(guild.id);
	const connection = joinVoiceChannel({
		channelId,
		guildId: guild.id,
		adapterCreator: guild.voiceAdapterCreator,
		selfDeaf: true,
		selfMute: true,
	});

	if (!existing) {
		connection.on(VoiceConnectionStatus.Disconnected, async (_, newState) => {
			if (
				newState.reason === VoiceConnectionDisconnectReason.WebSocketClose &&
				newState.closeCode === 4014
			) {
				try {
					await entersState(connection, VoiceConnectionStatus.Connecting, 5_000);
				} catch {
					connection.rejoin();
				}
			} else if (connection.rejoinAttempts < 5) {
				await new Promise((r) =>
					setTimeout(r, (connection.rejoinAttempts + 1) * 5_000),
				);
				connection.rejoin();
			} else {
				connection.destroy();
			}
		});
	}

	return connection;
}

client.once("clientReady", async (c) => {
	console.log(`Logged in as ${c.user.tag}`);

	const guild = await client.guilds.fetch(GUILD_ID);
	await guild.commands.set(commands);

	if (VOICE_CHANNEL_ID) {
		const conn = connect(guild, VOICE_CHANNEL_ID);
		await entersState(conn, VoiceConnectionStatus.Ready, 30_000);
		console.log(`Connected to voice channel ${VOICE_CHANNEL_ID}`);
	}
});

client.on("interactionCreate", async (interaction) => {
	if (!interaction.isChatInputCommand()) return;
	if (interaction.guildId !== GUILD_ID) return;

	if (!authorized.has(interaction.user.id)) {
		await interaction.reply({
			content: "You're not authorized to use this bot.",
			flags: MessageFlags.Ephemeral,
		});
		return;
	}

	const { commandName, guild } = interaction;
	const member = await guild.members.fetch(interaction.user.id);

	try {
		if (commandName === "come") {
			const channel = member.voice?.channel;
			if (!channel) {
				await interaction.reply({
					content: "Join a voice channel first.",
					flags: MessageFlags.Ephemeral,
				});
				return;
			}
			const conn = connect(guild, channel.id);
			await entersState(conn, VoiceConnectionStatus.Ready, 30_000);
			await interaction.reply({
				content: `Moved to **${channel.name}**.`,
				flags: MessageFlags.Ephemeral,
			});
			return;
		}

		if (commandName === "leave") {
			const conn = getVoiceConnection(guild.id);
			if (!conn) {
				await interaction.reply({
					content: "Not in a voice channel.",
					flags: MessageFlags.Ephemeral,
				});
				return;
			}
			conn.destroy();
			await interaction.reply({
				content: "Left voice channel.",
				flags: MessageFlags.Ephemeral,
			});
			return;
		}

		if (commandName === "where") {
			const conn = getVoiceConnection(guild.id);
			if (!conn) {
				await interaction.reply({
					content: "Not connected.",
					flags: MessageFlags.Ephemeral,
				});
				return;
			}
			const channelId = conn.joinConfig.channelId;
			const channel = guild.channels.cache.get(channelId);
			await interaction.reply({
				content: `In **${channel?.name ?? channelId}**.`,
				flags: MessageFlags.Ephemeral,
			});
			return;
		}

		if (commandName === "rename") {
			const name = interaction.options.getString("name");
			await guild.members.me.setNickname(name ?? null);
			await interaction.reply({
				content: name ? `Renamed to **${name}**.` : "Nickname reset.",
				flags: MessageFlags.Ephemeral,
			});
			return;
		}
	} catch (err) {
		console.error(err);
		const msg = {
			content: `Error: ${err.message}`,
			flags: MessageFlags.Ephemeral,
		};
		if (interaction.replied || interaction.deferred) {
			await interaction.followUp(msg);
		} else {
			await interaction.reply(msg);
		}
	}
});

client.login(DISCORD_TOKEN);
